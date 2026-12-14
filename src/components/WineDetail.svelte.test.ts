import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { tick } from 'svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseImport } from '../lib/csvImport'
import * as db from '../lib/db'
import { cropPhoto, processPhoto } from '../lib/photo'
import { settings } from '../lib/settings.svelte'
import { SHEET_DEBOUNCE_MS } from '../lib/sheetFile.svelte'
import { applyImport, patchWine, restore, store } from '../lib/store.svelte'
import { emptySheet } from '../lib/tasting'
import { deferred, fakeJpeg, makeMovement, makeTasting, makeWine } from '../lib/testing'
import { transcribeWine } from '../lib/transcribe'
import WineDetail from './WineDetail.svelte'

vi.mock('../lib/db')
vi.mock('../lib/store.svelte', async (original) => {
  const store = await original<typeof import('../lib/store.svelte')>()
  return { ...store, patchWine: vi.fn(store.patchWine) }
})
vi.mock('../lib/transcribe')
vi.mock('../lib/photo', async (original) => ({
  ...(await original<typeof import('../lib/photo')>()),
  processPhoto: vi.fn(async () => new Blob(['resized'], { type: 'image/jpeg' })),
  makeThumb: vi.fn(async () => new Blob(['thumb'], { type: 'image/jpeg' })),
  renderCrop: vi.fn(async (blob: Blob) => blob),
  cropPhoto: vi.fn(),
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

it('shows the site below the place and the designation as a chip, and saves an edited site', async () => {
  store.wines = [makeWine({ vintage: 2019, appellation: 'Meursault', site: 'Les Perrières', designation: 'AOC', region: 'Burgundy' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect([...document.querySelectorAll('.where')].map((e) => e.textContent)).toEqual(['2019 · Meursault · Burgundy', 'Les Perrières'])
  expect([...document.querySelectorAll('.tags .chip')].map((e) => e.textContent)).toContain('AOC')
  await fireEvent.click(button('Edit wine'))
  const site = screen.getByLabelText<HTMLInputElement>('Site')
  expect(site.value).toBe('Les Perrières')
  expect(screen.getByLabelText<HTMLInputElement>('Designation').value).toBe('AOC')
  await fireEvent.input(site, { target: { value: 'Les Charmes' } })

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].site).toBe('Les Charmes'))
  expect(store.wines[0].designation).toBe('AOC')
})

const pickPhoto = (input: HTMLInputElement) =>
  fireEvent.change(input, { target: { files: [new File(['label'], 'label.jpg', { type: 'image/jpeg' })] } })
const photoInput = (label: string) => screen.getByLabelText<HTMLInputElement>(label, { selector: 'input[type=file]' })
const thumbs = () => [...document.querySelectorAll<HTMLButtonElement>('.photos button.open')]

/** Saves the open editor, releasing its write. */
async function saveEditor() {
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
}

it('adds a picture to a wine without one on save', async () => {
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(thumbs()).toHaveLength(1))
  expect(db.putWine).not.toHaveBeenCalled()

  await saveEditor()

  const [wine, photos, , dropped] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual([photos![0].id])
  // IndexedDB rejects reactive proxies.
  expect(() => structuredClone(photos)).not.toThrow()
  expect(await photos![0].blob.text()).toBe('resized')
  expect(dropped).toEqual([])
  expect(store.wines[0].photoIds).toEqual(wine.photoIds)
})

it('adds a back label after the stored photo and can make it the cover', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(thumbs()).toHaveLength(2))
  expect(screen.getByText('Cover')).toBeTruthy()

  await fireEvent.click(thumbs()[1])
  await fireEvent.click(button('Make cover'))
  await fireEvent.click(button('Close'))
  await saveEditor()

  const [wine, photos, , dropped] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual([photos![0].id, 'old'])
  expect(dropped).toEqual([])
})

it('removes a stored picture on save', async () => {
  store.wines = [makeWine({ photoIds: ['old', 'back'] })]
  await openEditor()
  await fireEvent.click(screen.getAllByRole('button', { name: 'Remove picture' })[0])

  await saveEditor()

  expect(vi.mocked(db.putWine).mock.calls[0].slice(1)).toEqual([[], [], ['old']])
  expect(store.wines[0].photoIds).toEqual(['back'])
})

it('leaves the stored pictures alone when the edit is cancelled', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await fireEvent.click(screen.getAllByRole('button', { name: 'Remove picture' })[0])

  await fireEvent.click(button('Cancel'))

  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines[0].photoIds).toEqual(['old'])
})

it('drops a pending removal when a restore brings other pictures', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  await openEditor()
  await fireEvent.click(button('Remove picture'))
  expect(thumbs()).toHaveLength(0)
  const wines = [makeWine({ photoIds: ['restored'] })]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])

  await fireEvent.click(button('Save'))
  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(thumbs()).toHaveLength(1)

  await saveEditor()
  expect(store.wines[0].photoIds).toEqual(['restored'])
})

it('crops a stored photo in the editor and replaces it on save', async () => {
  const original = { id: 'old', blob: new Blob(['old']) }
  vi.mocked(db.getPhoto).mockResolvedValue(original)
  const crop = { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 as const }
  const cropped = { id: 'cropped', blob: new Blob(['crop']), original: original.blob, crop }
  vi.mocked(cropPhoto).mockResolvedValue(cropped)
  store.wines = [makeWine({ photoIds: ['old', 'back'] })]
  await openEditor()

  await fireEvent.click(thumbs()[0])
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(screen.getByRole('img', { name: /Kept area/ })).toBeTruthy())
  await fireEvent.click(button('Reset'))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull())
  expect(vi.mocked(cropPhoto).mock.calls[0]).toEqual([original, { x: 0, y: 0, width: 1, height: 1, rotation: 90 }])
  expect(() => structuredClone(vi.mocked(cropPhoto).mock.calls[0][1])).not.toThrow()
  await fireEvent.click(button('Close'))

  await saveEditor()
  expect(vi.mocked(db.putWine).mock.calls[0].slice(1)).toEqual([[cropped], [], ['old']])
  expect(store.wines[0].photoIds).toEqual(['cropped', 'back'])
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
  expect(name().matches(':disabled')).toBe(true)
  resized(new Blob(['first'], { type: 'image/jpeg' }))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
  expect(await vi.mocked(db.putWine).mock.calls[0][1]![0].blob.text()).toBe('first')
})

it('locks the picture controls during a restore', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  await openEditor()
  store.restoring = true

  await vi.waitFor(() => expect(photoInput('Add picture').matches(':disabled')).toBe(true))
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

it('saves once another picture follows an unreadable one', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('The picture could not be read. Try another one.')
  await fireEvent.click(button('Save'))

  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(thumbs()).toHaveLength(1))
  await saveEditor()

  expect(await vi.mocked(db.putWine).mock.calls[0][1]![0].blob.text()).toBe('resized')
})

it('keeps the form and the chosen picture when the write fails', async () => {
  vi.mocked(db.putWine).mockRejectedValueOnce(new DOMException('closed', 'InvalidStateError'))
  await openEditor()
  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(thumbs()).toHaveLength(1))

  await fireEvent.click(button('Save'))

  expect(await screen.findByText('The changes could not be saved. Try again.')).toBeTruthy()
  expect(screen.queryByText('Something changed in the meantime. Check and try again.')).toBeNull()
  expect(thumbs()).toHaveLength(1)
  expect(store.wines[0].photoIds).toEqual([])
})

it('saves the other changes once an unreadable picture is discarded', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  await openEditor()
  await fireEvent.input(name(), { target: { value: 'Renamed' } })
  await pickPhoto(photoInput('Add picture'))
  await screen.findByText('The picture could not be read. Try another one.')
  expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull()

  await fireEvent.click(button('Discard picture'))
  expect(screen.queryByText('The picture could not be read. Try another one.')).toBeNull()
  await saveEditor()

  expect(store.wines[0]).toMatchObject({ name: 'Renamed', photoIds: [] })
  expect(vi.mocked(db.putWine).mock.calls[0][1]).toEqual([])
})

it('says the picture is being prepared while it is resized', async () => {
  let resized!: (blob: Blob) => void
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((resolve) => (resized = resolve)))
  await openEditor()

  await pickPhoto(photoInput('Add picture'))

  expect(screen.getByRole('status').textContent).toBe('Preparing picture…')
  resized(new Blob(['first'], { type: 'image/jpeg' }))
  await vi.waitFor(() => expect(screen.queryByText('Preparing picture…')).toBeNull())
  expect(thumbs()).toHaveLength(1)
})

it('offers no more photos once a wine has six', async () => {
  const full = 'A wine keeps at most 6 photos. Remove one to add another.'
  store.wines = [makeWine({ photoIds: ['1', '2', '3', '4', '5', '6'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(screen.queryByLabelText('Add picture')).toBeNull()

  await fireEvent.click(button('Edit wine'))
  expect(photoInput('Add picture').disabled).toBe(true)
  expect(screen.getByText(full)).toBeTruthy()
})

it('tells how many photos were not added when the wine filled up meanwhile', async () => {
  store.wines = [makeWine({ photoIds: ['1', '2', '3', '4', '5'] })]
  let processed!: (blob: Blob) => void
  vi.mocked(processPhoto).mockImplementationOnce(() => new Promise((resolve) => (processed = resolve)))
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await pickPhoto(photoInput('Add picture'))
  store.wines[0] = { ...store.wines[0], photoIds: ['1', '2', '3', '4', '5', '6'] }
  processed(new Blob())

  expect(await screen.findByText('1 photo was not added: a wine keeps at most 6 photos.')).toBeTruthy()
  expect(screen.queryByText('The photo could not be added. Try again.')).toBeNull()
  expect(db.putWine).not.toHaveBeenCalled()
})

it('adds a first photo from the single button of the wine page', async () => {
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(screen.queryByText('Take picture')).toBeNull()
  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toHaveLength(1))
  const [wine, photos] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual([photos![0].id])
  expect(screen.queryByText('Add picture')).toBeNull()
})

it('adds a photo from the wine page viewer after the existing ones and shows it', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await pickPhoto(photoInput('Add picture'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toHaveLength(3))
  const [wine, photos] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual(['a', 'b', photos![0].id])
  await vi.waitFor(() => expect(screen.getByText('3 of 3')).toBeTruthy())
})

it('offers Take, Add and Replace next to Crop in the wine page viewer', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }))
  const actions = [...screen.getByRole('dialog').querySelectorAll('.tools > *')]
  expect(actions.map((e) => e.getAttribute('aria-label') ?? e.textContent!.trim())).toEqual([
    'Make cover',
    'Take',
    'Add',
    'Crop',
    'Replace',
    'Remove',
  ])
})

it('disables adding in the wine page viewer at the limit, but not replacing', async () => {
  store.wines = [makeWine({ photoIds: ['1', '2', '3', '4', '5', '6'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  expect(photoInput('Take picture').disabled).toBe(true)
  expect(photoInput('Add picture').disabled).toBe(true)
  expect(photoInput('Replace').disabled).toBe(false)
  expect(screen.getByText('A wine keeps at most 6 photos. Remove one to add another.')).toBeTruthy()
})

it('replaces the photo shown in the wine page viewer, keeping its place', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b', 'c'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }))
  await pickPhoto(photoInput('Replace'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toHaveLength(3))
  const [wine, photos, , dropped] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual(['a', photos![0].id, 'c'])
  expect(dropped).toEqual(['b'])
  expect(screen.getByText('2 of 3')).toBeTruthy()
})

it('tells in the viewer when a picture cannot replace the one shown', async () => {
  vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await pickPhoto(photoInput('Replace'))

  expect(await screen.findByText('The photo could not be replaced. Try again.')).toBeTruthy()
  expect(store.wines[0].photoIds).toEqual(['a', 'b'])
})

it('makes another photo the cover from the wine page viewer', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }))
  expect(screen.getByText('2 of 2')).toBeTruthy()
  await fireEvent.click(button('Make cover'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toEqual(['b', 'a']))
  expect(screen.getByText('1 of 2')).toBeTruthy()
})

it('removes a photo from the wine page viewer once confirmed', async () => {
  vi.stubGlobal('confirm', vi.fn(() => true))
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await fireEvent.click(button('Remove'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toEqual(['b']))
  expect(vi.mocked(db.putWine).mock.calls[0].slice(1)).toEqual([[], [], ['a']])
  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('applies a photo change queued behind another to the list that one left', async () => {
  vi.stubGlobal('confirm', vi.fn(() => true))
  store.wines = [makeWine({ photoIds: ['a', 'b', 'c'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 3' }))
  await fireEvent.click(button('Make cover'))
  await fireEvent.click(button('Remove'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()
  await vi.waitFor(() => expect(pending).toHaveLength(2))
  pending[1]()

  await vi.waitFor(() => expect(store.wines[0].photoIds).toEqual(['a', 'b']))
  expect(vi.mocked(db.putWine).mock.calls.map((call) => call[3])).toEqual([[], ['c']])
})

it('tells when a photo change no longer applies', async () => {
  const alert = vi.fn()
  vi.stubGlobal('alert', alert)
  vi.stubGlobal('confirm', vi.fn(() => true))
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }))
  await fireEvent.click(button('Make cover'))
  await fireEvent.click(button('Remove'))
  const wines = [makeWine({ photoIds: ['restored'] })]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  void restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('Something changed in the meantime. Check and try again.'))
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

it('shows no picture buttons on the wine page of a wine with photos, and all of them in the edit page', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(thumbs()).toHaveLength(2)
  for (const label of ['Take picture', 'Add picture']) expect(screen.queryByText(label)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull()

  await fireEvent.click(button('Edit wine'))

  for (const label of ['Take picture', 'Add picture']) expect(screen.getByText(label)).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Remove picture' })).toHaveLength(2)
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
  store.wines = [makeWine({ id: 'w1', photoIds: ['p1'] })]
  const { unmount } = render(WineDetail, { wineId: 'w1', onclose: () => {} })

  store.wines = [makeWine({ id: 'w1', photoIds: ['p2'] })]
  await vi.waitFor(() => expect(document.querySelector<HTMLImageElement>('section.hero img')?.src).toBe('blob:photo-1'))

  resolveFirst({ id: 'p1', blob: new Blob(['p1']) })
  await new Promise((resolve) => setTimeout(resolve))

  expect(document.querySelector<HTMLImageElement>('section.hero img')?.src).toBe('blob:photo-1')
  expect(created).toEqual(['blob:photo-1'])
  expect(revoked).toEqual([])

  unmount()
  expect(revoked).toEqual(['blob:photo-1'])
})

it('opens the cover in the viewer and closes it on Escape', async () => {
  vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', blob: new Blob(['img']) })
  store.wines = [makeWine({ photoIds: ['p1'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  const photo = await vi.waitFor(() => {
    const btn = document.querySelector<HTMLButtonElement>('button.photo')
    expect(btn).not.toBeNull()
    return btn!
  })

  await fireEvent.click(photo)
  const dialog = screen.getByRole('dialog', { name: 'Photos' })
  await vi.waitFor(() => expect(dialog.querySelector('.stage img')).not.toBeNull())

  await fireEvent.keyDown(dialog, { key: 'Escape' })
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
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

it('crops a photo of a stored tasting from its summary', async () => {
  vi.mocked(db.getPhoto).mockImplementation(async (id) => ({ id, blob: new Blob([id]) }))
  const cropped = { id: 'c1', blob: new Blob(['crop']) }
  vi.mocked(cropPhoto).mockResolvedValue(cropped)
  store.tastings = [makeTasting({ sheet: { ...emptySheet(), photoIds: ['p1', 'p2'] } })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })

  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 2' }))
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))

  await vi.waitFor(() => expect(store.tastings[0].sheet?.photoIds).toEqual(['p1', 'c1']))
  expect(vi.mocked(db.putTasting).mock.calls[0].slice(1)).toEqual([[cropped], ['p2']])
})

it('reads the photo text in the background, again once the photos change', async () => {
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(transcribeWine).toHaveBeenCalledExactlyOnceWith('w1')

  store.wines[0] = { ...store.wines[0], photoIds: ['added'] }
  await vi.waitFor(() => expect(transcribeWine).toHaveBeenCalledTimes(2))
  store.wines[0] = { ...store.wines[0], name: 'Renamed' }
  await new Promise((resolve) => setTimeout(resolve))
  expect(transcribeWine).toHaveBeenCalledTimes(2)
})

it('saves a text edited in the viewer on the stored photo', async () => {
  vi.mocked(db.getPhoto).mockImplementation(async (id) => ({ id, blob: new Blob([id]), text: 'MUSAR' }))
  vi.mocked(db.putPhotos).mockResolvedValue()
  store.wines = [makeWine({ photoIds: ['front', 'back'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })

  await fireEvent.click(thumbs()[1])
  const text = await screen.findByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(text.value).toBe('MUSAR'))
  await fireEvent.input(text, { target: { value: 'Château Musar\nGaston Hochar' } })
  await fireEvent.change(text)

  await vi.waitFor(() => expect(db.putPhotos).toHaveBeenCalledWith([{ id: 'back', blob: expect.any(Blob), text: 'Château Musar\nGaston Hochar' }]))
})

/** Waits until the sheet the page shows is built, past the debounce. */
const sheetBuilt = () => new Promise((resolve) => setTimeout(resolve, SHEET_DEBOUNCE_MS + 50))

function stubShare() {
  const share = vi.fn(async (_: { files: File[] }) => {})
  vi.stubGlobal('navigator', { ...navigator, canShare: () => true, share })
  return share
}

it('shares the wine as a PDF named after it', async () => {
  const share = stubShare()
  store.tastings = [makeTasting({ notes: 'Ripe plums' })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await sheetBuilt()
  await fireEvent.click(button('Share as PDF'))
  expect(share).toHaveBeenCalledOnce()
  const [file] = share.mock.calls[0][0].files
  expect(file).toMatchObject({ name: 'producer-wine-2020.pdf', type: 'application/pdf' })
  const text = await file.text()
  expect(text.startsWith('%PDF-1.4')).toBe(true)
  expect(text).toContain('(Ripe plums) Tj')
  expect(button('Share as PDF').disabled).toBe(false)
})

it('shares a prepared sheet within the tap, with no await before', async () => {
  const share = stubShare()
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await sheetBuilt()
  button('Share as PDF').click()
  expect(share).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('asks for a second tap when the sheet is not built yet', async () => {
  const share = stubShare()
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button('Share as PDF'))
  const dialog = await screen.findByRole('dialog', { name: 'Your PDF is ready.' })
  expect(share).not.toHaveBeenCalled()
  within(dialog).getByRole('button', { name: 'Share' }).click()
  expect(share).toHaveBeenCalledOnce()
  expect(share.mock.calls[0][0].files[0].name).toBe('producer-wine-2020.pdf')
})

const changes = [
  { name: 'a wine field', change: () => (store.wines[0] = { ...store.wines[0], name: 'Clos' }), shows: '(Clos 2020) Tj' },
  { name: 'a tasting', change: () => (store.tastings = [makeTasting({ notes: 'Smoky' })]), shows: '(Smoky) Tj' },
  { name: 'the language', change: () => (settings.locale = 'fr'), shows: '(Un vin rouge.) Tj' },
  { name: 'the temperature unit', change: () => (settings.tempUnit = 'F'), shows: '(61' },
  { name: 'the cover photo', change: () => (store.wines[0] = { ...store.wines[0], photoIds: ['p'] }), shows: '/Width 30' },
]
it.each(changes)('rebuilds the sheet after $name changes', async ({ change, shows }) => {
  const share = stubShare()
  settings.tempUnit = 'C'
  store.wines = [makeWine({ servingMinC: 16, servingMaxC: 18 })]
  vi.mocked(db.getPhoto).mockImplementation(async (id) => ({ id, blob: new Blob([fakeJpeg(30, 40)]) }))
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await sheetBuilt()
  change()
  await tick()
  button(/Share as PDF|Partager en PDF/).click()
  expect(share).not.toHaveBeenCalled()
  await fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })

  await sheetBuilt()
  button(/Share as PDF|Partager en PDF/).click()
  expect(share).toHaveBeenCalledOnce()
  expect(await share.mock.calls[0][0].files[0].text()).toContain(shows)
})

it('dates the sheet anew after midnight', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    vi.setSystemTime(new Date(2026, 2, 1, 23, 59))
    const share = stubShare()
    render(WineDetail, { wineId: 'w1', onclose: () => {} })
    await vi.advanceTimersByTimeAsync(SHEET_DEBOUNCE_MS + 50)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    await vi.advanceTimersByTimeAsync(SHEET_DEBOUNCE_MS + 50)
    button('Share as PDF').click()
    expect(share).toHaveBeenCalledOnce()
    expect(await share.mock.calls[0][0].files[0].text()).toContain('March 2, 2026')
  } finally {
    vi.useRealTimers()
  }
})

it('drops a replace whose picture was still processed when a backup was restored', async () => {
  const processed = deferred<Blob>()
  vi.mocked(processPhoto).mockReturnValueOnce(processed.promise)
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await pickPhoto(photoInput('Replace'))

  const wines = $state.snapshot(store.wines)
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])
  processed.resolve(new Blob(['resized'], { type: 'image/jpeg' }))

  expect(await screen.findAllByText('The photo could not be replaced. Try again.')).not.toHaveLength(0)
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines[0].photoIds).toEqual(['a', 'b'])
})

it('tells on the wine page when an add fails after the viewer was closed', async () => {
  const processed = deferred<Blob>()
  vi.mocked(processPhoto).mockReturnValueOnce(processed.promise)
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[0])
  await pickPhoto(photoInput('Add picture'))
  await fireEvent.click(button('Close'))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByText('Preparing picture…')).toBeTruthy()

  processed.reject(new Error('decode'))
  expect(await screen.findByText('The photo could not be added. Try again.')).toBeTruthy()
})

it('opens the photos from the hero glyph when the cover does not load', async () => {
  store.wines = [makeWine({ photoIds: ['a'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  expect(thumbs()).toHaveLength(0)

  await fireEvent.click(button('Open photo 1'))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(photoInput('Replace')).toBeTruthy()
})

it('shows the new photo in the viewer once it replaced the one shown', async () => {
  vi.mocked(db.getPhoto).mockImplementation(async (id) => ({ id, blob: new Blob([id]), text: `text of ${id}` }))
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(thumbs()[1])
  const text = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label').value
  await vi.waitFor(() => expect(text()).toBe('text of b'))
  await pickPhoto(photoInput('Replace'))
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  pending[0]()

  await vi.waitFor(() => expect(store.wines[0].photoIds[1]).not.toBe('b'))
  const replaced = store.wines[0].photoIds[1]
  await vi.waitFor(() => expect(text()).toBe(`text of ${replaced}`))
  expect(screen.getByText('2 of 2')).toBeTruthy()
})
