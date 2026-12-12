import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseImport } from '../lib/csvImport'
import * as db from '../lib/db'
import { processPhoto } from '../lib/photo'
import { settings } from '../lib/settings.svelte'
import { applyImport, patchWine, restore, store } from '../lib/store.svelte'
import { makeMovement, makeTasting, makeWine } from '../lib/testing'
import WineDetail from './WineDetail.svelte'

vi.mock('../lib/db')
vi.mock('../lib/store.svelte', async (original) => {
  const store = await original<typeof import('../lib/store.svelte')>()
  return { ...store, patchWine: vi.fn(store.patchWine) }
})
vi.mock('../lib/photo', async (original) => ({
  ...(await original<typeof import('../lib/photo')>()),
  processPhoto: vi.fn(async () => new Blob(['resized'], { type: 'image/jpeg' })),
  makeThumb: vi.fn(async () => new Blob(['thumb'], { type: 'image/jpeg' })),
}))

/** Holds each wine write until the test releases it. */
let pending: (() => void)[] = []
const home = { id: 'home', name: '', position: 0, storage: {} }

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  pending = []
  vi.mocked(db.putWine).mockImplementation(() => new Promise<void>((resolve) => pending.push(resolve)))
  vi.mocked(db.getLwin).mockResolvedValue(undefined)
  vi.mocked(db.getPhoto).mockResolvedValue(undefined)
  settings.locale = 'en'
  URL.createObjectURL = () => 'blob:photo'
  URL.revokeObjectURL = () => {}
  Object.assign(store, { wines: [makeWine()], tastings: [], cellars: [home], movements: [], racks: [], placements: [], restoring: false })
})

async function openEditor() {
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Edit wine' }))
}

const name = () => screen.getByLabelText<HTMLInputElement>('Wine name')
const button = (label: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name: label })

it('labels the first tile Tasted only for a wine tasted and never stocked', async () => {
  store.tastings = [makeTasting()]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(screen.getByText('Tasted only')).toBeTruthy()
  expect(screen.queryByText('In stock')).toBeNull()
})

it('keeps In stock for a wine drunk to zero', async () => {
  store.tastings = [makeTasting()]
  store.movements = [makeMovement({ id: 'a', cellarId: 'home' }), makeMovement({ id: 'b', kind: 'consume', cellarId: 'home' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(screen.getByText('In stock')).toBeTruthy()
  expect(screen.queryByText('Tasted only')).toBeNull()
})

it('keeps the draft after a restore and saves it on retry', async () => {
  await openEditor()
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  const wines = $state.snapshot(store.wines)
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])

  await fireEvent.click(button('Save'))

  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(name().value).toBe('Renamed')
  expect(store.wines[0].name).toBe('Wine')

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0].name).toBe('Renamed')
})

it('shows the restored values after a stale save and keeps them on retry', async () => {
  await openEditor()
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  const wines = [makeWine({ vintage: 2019 })]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])

  await fireEvent.click(button('Save'))
  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(name().value).toBe('Renamed')
  expect(screen.getByLabelText<HTMLInputElement>('Vintage').value).toBe('2019')

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0]).toMatchObject({ name: 'Renamed', vintage: 2019 })
})

it('closes the tasting editor when a restore removes the tasting', async () => {
  store.tastings = [makeTasting()]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button('Edit tasting'))
  expect(screen.getByLabelText('Notes')).toBeTruthy()

  const wines = $state.snapshot(store.wines)
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])

  await vi.waitFor(() => expect(screen.queryByLabelText('Notes')).toBeNull())
})

it('keeps the editor and its actions locked until the save lands', async () => {
  await openEditor()
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  await fireEvent.click(button('Save'))

  await vi.waitFor(() => expect(pending).toHaveLength(1))
  expect(button('Cancel').disabled).toBe(true)
  expect(button('Save').disabled).toBe(true)

  pending[0]()
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0].name).toBe('Renamed')
})

it('keeps the code an import gave the wine while its editor was open', async () => {
  let imported!: () => void
  vi.mocked(db.putImport).mockImplementation(() => new Promise<void>((resolve) => (imported = resolve)))
  const parsed = parseImport('name,producer,vintage,lwin,quantity\nWine,Producer,2020,1066553,1', 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  const done = applyImport(parsed.rows, { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() })
  await vi.waitFor(() => expect(db.putImport).toHaveBeenCalled())

  await openEditor()
  imported()
  await done
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0]).toMatchObject({ name: 'Renamed', lwin: '1066553' })
})

it('shows Edit and Delete without a menu, and asks before deleting', async () => {
  vi.mocked(db.deleteWine).mockResolvedValue()
  const onclose = vi.fn()
  render(WineDetail, { wineId: 'w1', onclose })
  expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)

  await fireEvent.click(button('Delete wine'))
  expect(store.wines).toHaveLength(1)

  await fireEvent.click(button('Delete wine'))
  await vi.waitFor(() => expect(onclose).toHaveBeenCalled())
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(store.wines).toHaveLength(0)
})

it('keeps the menu for the calendar export only', async () => {
  store.wines = [makeWine({ drinkBy: '2030-01-01' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button('More actions'))
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent?.trim())).toEqual(['Add to calendar (.ics)'])
})

it('shows the appellation before the region and saves an edited one', async () => {
  store.wines = [makeWine({ vintage: 2016, appellation: 'Pauillac', region: 'Bordeaux', country: 'France' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(document.querySelector('.where')?.textContent).toBe('2016 · Pauillac · Bordeaux, France')
  await fireEvent.click(button('Edit wine'))
  const appellation = screen.getByLabelText<HTMLInputElement>('Appellation')
  expect(appellation.value).toBe('Pauillac')
  await fireEvent.input(appellation, { target: { value: 'Saint-Julien' } })

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].appellation).toBe('Saint-Julien'))
  expect(store.wines[0].region).toBe('Bordeaux')
})

const pickPhoto = (input: HTMLInputElement) =>
  fireEvent.change(input, { target: { files: [new File(['label'], 'label.jpg', { type: 'image/jpeg' })] } })
const photoInput = (label: string) => screen.getByText(label).querySelector<HTMLInputElement>('input[type=file]')!

it('adds a picture to a wine without one on save', async () => {
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  expect(await screen.findByText('Change picture')).toBeTruthy()
  expect(db.putWine).not.toHaveBeenCalled()

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  const [wine, photo, , replaced] = vi.mocked(db.putWine).mock.calls[0]
  expect(photo).toMatchObject({ id: wine.photoId })
  // IndexedDB rejects reactive proxies.
  expect(() => structuredClone(photo)).not.toThrow()
  expect(await photo!.blob.text()).toBe('resized')
  expect(replaced).toBeNull()
  expect(store.wines[0].photoId).toBe(photo!.id)
})

it('previews the chosen picture and drops the preview once removed', async () => {
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('Change picture')
  expect(document.querySelector<HTMLImageElement>('img.preview')?.src).toBe('blob:photo')

  await fireEvent.click(button('Remove picture'))

  expect(document.querySelector('img.preview')).toBeNull()
})

it('saves a removal without waiting for the picture still being resized', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise(() => {}))
  await openEditor()
  await pickPhoto(photoInput('Change picture'))
  await fireEvent.click(button('Remove picture'))

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoId).toBeNull())
})

it('leaves the stored picture alone when the edit is cancelled', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  await openEditor()
  await pickPhoto(photoInput('Change picture'))
  await fireEvent.click(button('Remove picture'))
  expect(screen.getByText('Add picture')).toBeTruthy()

  await fireEvent.click(button('Cancel'))

  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines[0].photoId).toBe('old')
})

it('removes the stored picture on save', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  await openEditor()
  await fireEvent.click(button('Remove picture'))

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoId).toBeNull())
  expect(vi.mocked(db.putWine).mock.calls[0].slice(1)).toEqual([null, [], 'old'])
})

it('drops a pending removal when a restore brings another picture', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  await openEditor()
  await fireEvent.click(button('Remove picture'))
  const wines = [makeWine({ photoId: 'restored' })]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])

  await fireEvent.click(button('Save'))
  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(screen.getByText('Change picture')).toBeTruthy()

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0].photoId).toBe('restored')
})

it('locks the picture while a save waits for it', async () => {
  let resized!: (blob: Blob) => void
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((resolve) => (resized = resolve)))
  await openEditor()
  const input = photoInput('Add picture')
  await pickPhoto(input)

  await fireEvent.click(button('Save'))
  expect(input.matches(':disabled')).toBe(true)
  expect(photoInput('Take picture').matches(':disabled')).toBe(true)
  resized(new Blob(['first'], { type: 'image/jpeg' }))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(await vi.mocked(db.putWine).mock.calls[0][1]!.blob.text()).toBe('first')
})

it('locks the picture controls during a restore', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  await openEditor()
  store.restoring = true

  await vi.waitFor(() => expect(photoInput('Change picture').matches(':disabled')).toBe(true))
  expect(button('Remove picture').matches(':disabled')).toBe(true)
})

it('stops the save and shows why when the picture it waits for cannot be read', async () => {
  let fail!: () => void
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((_, reject) => (fail = () => reject(new Error('decode')))))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))

  await fireEvent.click(button('Save'))
  fail()

  expect(await screen.findByText('The picture could not be read. Try another one.')).toBeTruthy()
  expect(screen.getByLabelText('Wine name')).toBeTruthy()
  expect(db.putWine).not.toHaveBeenCalled()
})

it('stops the save when the picture failed before Save', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('The picture could not be read. Try another one.')

  await fireEvent.click(button('Save'))
  await fireEvent.click(button('Save'))

  await vi.waitFor(() => expect(button('Save').disabled).toBe(false))
  expect(screen.getByLabelText('Wine name')).toBeTruthy()
  expect(db.putWine).not.toHaveBeenCalled()
})

it('saves once another picture replaces an unreadable one', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('The picture could not be read. Try another one.')
  await fireEvent.click(button('Save'))

  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('Change picture')
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(await vi.mocked(db.putWine).mock.calls[0][1]!.blob.text()).toBe('resized')
})

it('keeps the form and the chosen picture when the write fails', async () => {
  vi.mocked(db.putWine).mockRejectedValueOnce(new DOMException('closed', 'InvalidStateError'))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('Change picture')

  await fireEvent.click(button('Save'))

  expect(await screen.findByText('The changes could not be saved. Try again.')).toBeTruthy()
  expect(screen.queryByText('Something changed in the meantime. Check and try again.')).toBeNull()
  expect(screen.getByText('Change picture')).toBeTruthy()
  expect(store.wines[0].photoId).toBeNull()
})

it('saves the other changes once an unreadable first picture is discarded', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  await openEditor()
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('The picture could not be read. Try another one.')
  expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull()

  await fireEvent.click(button('Discard picture'))
  expect(screen.queryByText('The picture could not be read. Try another one.')).toBeNull()
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(store.wines[0]).toMatchObject({ name: 'Renamed', photoId: null })
  expect(vi.mocked(db.putWine).mock.calls[0][1]).toBeNull()
})

it('locks the form while a save waits for the picture', async () => {
  let resized!: (blob: Blob) => void
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((resolve) => (resized = resolve)))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))

  await fireEvent.click(button('Save'))
  expect(name().matches(':disabled')).toBe(true)
  resized(new Blob(['first'], { type: 'image/jpeg' }))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
})

it('lets an unexpected save error through', async () => {
  const listeners = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  const unhandled = new Promise((resolve) => process.once('unhandledRejection', resolve))
  try {
    vi.mocked(patchWine).mockRejectedValueOnce(new Error('bug'))
    await openEditor()
    await fireEvent.click(button('Save'))
    expect(await unhandled).toMatchObject({ message: 'bug' })
  } finally {
    for (const listener of listeners) process.on('unhandledRejection', listener)
  }
  expect(button('Save').disabled).toBe(false)
})

it('reports a failed inline save and shows the stored date again', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  store.wines[0].drinkBy = '2030-01-01'
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Drink before/))
  const input = screen.getByLabelText<HTMLInputElement>('Drink before')

  await fireEvent.change(input, { target: { value: '2031-06-01' } })

  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('The changes could not be saved. Try again.'))
  expect(screen.getByLabelText<HTMLInputElement>('Drink before').value).toBe('2030-01-01')
  expect(store.wines[0].drinkBy).toBe('2030-01-01')
})

it('reports a failed wishlist toggle', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  render(WineDetail, { wineId: 'w1', onclose: () => {} })

  await fireEvent.click(button('Add to wishlist'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('The changes could not be saved. Try again.'))
  expect(button('Add to wishlist').getAttribute('aria-pressed')).toBe('false')
})

it('reports a failed value save and shows the stored value again', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  store.wines[0].value = 20
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Value per bottle/))
  const input = screen.getByLabelText<HTMLInputElement>('Current value per bottle')

  await fireEvent.input(input, { target: { value: '35' } })
  await fireEvent.change(input)

  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('The changes could not be saved. Try again.'))
  expect(screen.getByLabelText<HTMLInputElement>('Current value per bottle').value).toBe('20')
  expect(store.wines[0].value).toBe(20)
})

it('does not report a saved inline edit', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockResolvedValue()
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Taste again on/))

  await fireEvent.click(button('+1 yr'))

  await vi.waitFor(() => expect(store.wines[0].tasteAgainOn).not.toBeNull())
  expect(alert).not.toHaveBeenCalled()
})

it('reports a failed taste again chip and keeps the stored date', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  store.wines[0].tasteAgainOn = '2030-01-01'
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Taste again on/))

  await fireEvent.click(button('+1 yr'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('The changes could not be saved. Try again.'))
  expect(screen.getByLabelText<HTMLInputElement>('Taste again on').value).toBe('2030-01-01')
  expect(store.wines[0].tasteAgainOn).toBe('2030-01-01')
})

it('leaves an open date input alone when another inline save fails', async () => {
  vi.stubGlobal('alert', vi.fn())
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Drink before/))
  const input = screen.getByLabelText<HTMLInputElement>('Drink before')
  input.focus()
  input.value = '2031-06-01'

  await fireEvent.click(button('Add to wishlist'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalled())
  expect(screen.getByLabelText('Drink before')).toBe(input)
  expect(input.value).toBe('2031-06-01')
})

it('keeps a value typed while a failed value save was pending', async () => {
  vi.stubGlobal('alert', vi.fn())
  let reject!: (error: Error) => void
  vi.mocked(db.putWine).mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
  store.wines[0].value = 20
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Value per bottle/))
  const input = screen.getByLabelText<HTMLInputElement>('Current value per bottle')
  await fireEvent.input(input, { target: { value: '35' } })
  await fireEvent.change(input)

  await fireEvent.input(input, { target: { value: '40' } })
  reject(new Error('quota'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalled())
  expect(screen.getByLabelText<HTMLInputElement>('Current value per bottle').value).toBe('40')
})

it('keeps unfinished text typed while a failed clear was pending', async () => {
  vi.stubGlobal('alert', vi.fn())
  let reject!: (error: Error) => void
  vi.mocked(db.putWine).mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
  store.wines[0].value = 20
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Value per bottle/))
  const input = screen.getByLabelText<HTMLInputElement>('Current value per bottle')
  await fireEvent.input(input, { target: { value: '' } })
  await fireEvent.change(input)

  await fireEvent.input(input, { target: { value: '100/' } })
  reject(new Error('quota'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalled())
  expect(screen.getByLabelText<HTMLInputElement>('Current value per bottle').value).toBe('100/')
})

it('keeps an unfinished date typed while a failed clear was pending', async () => {
  vi.stubGlobal('alert', vi.fn())
  let reject!: (error: Error) => void
  vi.mocked(db.putWine).mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
  store.wines[0].drinkBy = '2030-01-01'
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button(/^Drink before/))
  const input = screen.getByLabelText<HTMLInputElement>('Drink before')
  await fireEvent.input(input, { target: { value: '' } })
  await fireEvent.change(input)

  // A date input reports an unfinished date as '', like a cleared one.
  await fireEvent.input(input, { target: { value: '' } })
  reject(new Error('quota'))

  await vi.waitFor(() => expect(alert).toHaveBeenCalled())
  expect(input.value).toBe('')
})

it('shows the picture controls only in the edit page', async () => {
  store.wines = [makeWine({ photoId: 'old' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  for (const label of ['Take picture', 'Add picture', 'Change picture', 'Remove picture']) {
    expect(screen.queryByText(label)).toBeNull()
  }

  await fireEvent.click(button('Edit wine'))

  for (const label of ['Take picture', 'Change picture', 'Remove picture']) {
    expect(screen.getByText(label)).toBeTruthy()
  }
})

it('says the picture is being prepared while it is resized', async () => {
  let resized!: (blob: Blob) => void
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((resolve) => (resized = resolve)))
  await openEditor()

  await pickPhoto(photoInput('Add picture'))

  expect(screen.getByRole('status').textContent).toBe('Preparing picture…')
  resized(new Blob(['first'], { type: 'image/jpeg' }))
  await vi.waitFor(() => expect(screen.queryByText('Preparing picture…')).toBeNull())
  expect(screen.getByText('Change picture')).toBeTruthy()
})

it('ignores a late-resolving photo after switching and revokes the active URL on unmount', async () => {
  let resolveFirst!: (photo: { id: string; blob: Blob }) => void
  const created: string[] = []
  const revoked: string[] = []
  let seq = 0
  URL.createObjectURL = () => {
    const url = `blob:photo-${++seq}`
    created.push(url)
    return url
  }
  URL.revokeObjectURL = (url: string) => revoked.push(url)
  vi.mocked(db.getPhoto).mockImplementation((id) => {
    if (id === 'p1') return new Promise((resolve) => (resolveFirst = resolve))
    return Promise.resolve({ id, blob: new Blob([id]) })
  })
  store.wines = [makeWine({ id: 'w1', photoId: 'p1' })]
  const { unmount } = render(WineDetail, { wineId: 'w1', onclose: () => {} })

  store.wines = [makeWine({ id: 'w1', photoId: 'p2' })]
  await vi.waitFor(() => expect(document.querySelector<HTMLImageElement>('section.hero img')?.src).toBe('blob:photo-1'))

  resolveFirst({ id: 'p1', blob: new Blob(['p1']) })
  await new Promise((resolve) => setTimeout(resolve))

  expect(document.querySelector<HTMLImageElement>('section.hero img')?.src).toBe('blob:photo-1')
  expect(created).toEqual(['blob:photo-1'])
  expect(revoked).toEqual([])

  unmount()
  expect(revoked).toEqual(['blob:photo-1'])
})

it('closes the fullscreen hero photo on Escape', async () => {
  vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', blob: new Blob(['img']) })
  store.wines = [makeWine({ photoId: 'p1' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  const photo = await vi.waitFor(() => {
    const btn = document.querySelector<HTMLButtonElement>('button.photo')
    expect(btn).not.toBeNull()
    return btn!
  })

  await fireEvent.click(photo)
  expect(photo.classList.contains('fullscreen')).toBe(true)

  await fireEvent.keyDown(window, { key: 'Escape' })
  expect(photo.classList.contains('fullscreen')).toBe(false)
})

it('keeps adding and editing a tasting mutually exclusive', async () => {
  store.tastings = [makeTasting({ id: 't1', notes: 'First' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })

  await fireEvent.click(button('Edit tasting'))
  expect(screen.getAllByRole('button', { name: 'Save tasting' })).toHaveLength(1)

  await fireEvent.click(button('Add a tasting'))
  expect(screen.getAllByRole('button', { name: 'Save tasting' })).toHaveLength(1)
  expect(screen.getByText('First')).toBeTruthy()

  await fireEvent.click(button('Edit tasting'))
  expect(screen.getAllByRole('button', { name: 'Save tasting' })).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Add a tasting' })).toBeTruthy()
})
