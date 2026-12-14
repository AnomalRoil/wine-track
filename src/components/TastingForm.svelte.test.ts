import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import * as db from '../lib/db'
import * as photoLib from '../lib/photo'
import { settings } from '../lib/settings.svelte'
import { restore, store } from '../lib/store.svelte'
import { emptySheet } from '../lib/tasting'
import { makeTasting, makeWine } from '../lib/testing'
import type { Photo, Tasting } from '../lib/types'
import TastingForm from './TastingForm.svelte'

vi.mock('../lib/db')
vi.mock('../lib/photo')

beforeEach(() => {
  vi.resetAllMocks()
  settings.locale = 'en'
  Object.assign(store, { wines: [makeWine()], tastings: [makeTasting()], cellars: [], movements: [], racks: [], placements: [], restoring: false })
})

/** Restores `tastings` and `photos` as the database would store and reload them. */
function restoreWith(tastings: Tasting[], photos: Photo[] = []): Promise<number> {
  vi.mocked(db.replaceAll).mockImplementation(async (data) => void vi.mocked(db.loadAll).mockResolvedValue(data))
  return restore({ wines: $state.snapshot(store.wines), tastings, cellars: [], movements: [], racks: [], placements: [] }, photos)
}

const photo = (id: string): Photo => ({ id, blob: new Blob() })

it('keeps the draft after a restore and saves it on retry', async () => {
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone })
  const notes = screen.getByLabelText<HTMLTextAreaElement>('Notes')
  await fireEvent.input(notes, { target: { value: 'Flint' } })
  await restoreWith($state.snapshot(store.tastings))

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(notes.value).toBe('Flint')
  expect(store.tastings[0].notes).toBe('')

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  expect(store.tastings[0].notes).toBe('Flint')
})

it('drops photos a restore removed before saving the kept draft', async () => {
  const sheet = { ...emptySheet(), photoIds: ['p1', 'p2'] }
  store.tastings = [makeTasting({ sheet })]
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone })
  await restoreWith([makeTasting({ sheet: { ...sheet, photoIds: ['p1'] } })], [photo('p1')])

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))
  await screen.findByText('Something changed in the meantime. Check and try again.')
  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  expect(store.tastings[0].sheet?.photoIds).toEqual(['p1'])
})

it('keeps photos a restore brought when saving the kept draft', async () => {
  const sheet = { ...emptySheet(), photoIds: ['p1', 'p2'] }
  store.tastings = [makeTasting({ sheet })]
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone })
  await restoreWith([makeTasting({ sheet: { ...sheet, photoIds: ['p1', 'p3'] } })], [photo('p1'), photo('p3')])

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))
  await screen.findByText('Something changed in the meantime. Check and try again.')
  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  expect(store.tastings[0].sheet?.photoIds).toEqual(['p1', 'p3'])
  expect(vi.mocked(db.putTasting).mock.lastCall?.[2]).toEqual([])
})

it('drops photos a restore references without an image when saving the kept draft', async () => {
  const sheet = { ...emptySheet(), photoIds: ['p1', 'p2'] }
  store.tastings = [makeTasting({ sheet })]
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone })
  await restoreWith([makeTasting({ sheet: { ...sheet, photoIds: ['p1', 'p2', 'p3'] } })], [photo('p1')])

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))
  await screen.findByText('Something changed in the meantime. Check and try again.')
  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  expect(store.tastings[0].sheet?.photoIds).toEqual(['p1'])
})

it('labels the rating dial, supports Home/End, exposes sheet gallery/conclusion, and locks on restore', async () => {
  render(TastingForm, { wineId: 'w1', color: 'red', ondone: () => {} })
  const slider = screen.getByRole('slider', { name: 'Rating' })
  await fireEvent.keyDown(slider, { key: 'Home' })
  expect(slider.getAttribute('aria-valuenow')).toBe('1')
  await fireEvent.keyDown(slider, { key: 'End' })
  expect(slider.getAttribute('aria-valuenow')).toBe('5')

  await fireEvent.click(screen.getByRole('button', { name: /Detailed tasting sheet/ }))
  expect(screen.getByLabelText('Conclusion')).toBeTruthy()
  expect(screen.getByText('Take a photo').querySelector('input[capture="environment"]')).toBeTruthy()
  expect(screen.getByText('Choose from gallery').querySelector('input[type="file"]:not([capture])')).toBeTruthy()

  store.restoring = true
  await vi.waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('Notes').matches(':disabled')).toBe(true))
})

it('retains a photo still processing when the detailed sheet is collapsed', async () => {
  let resolvePhoto!: (blob: Blob) => void
  const processed = new Blob(['full'])
  const thumb = new Blob(['thumb'])
  vi.mocked(photoLib.processPhoto).mockReturnValueOnce(new Promise((resolve) => (resolvePhoto = resolve)))
  vi.mocked(photoLib.makeThumb).mockResolvedValueOnce(thumb)

  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', ondone })
  const toggle = screen.getByRole('button', { name: /Detailed tasting sheet/ })
  await fireEvent.click(toggle)

  const input = screen.getByText('Choose from gallery').querySelector('input[type="file"]') as HTMLInputElement
  await fireEvent.change(input, { target: { files: [new File(['raw'], 'glass.jpg', { type: 'image/jpeg' })] } })

  // Collapse while processPhoto() is still pending.
  await fireEvent.click(toggle)
  const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save tasting' })
  expect(save.disabled).toBe(true)

  resolvePhoto(processed)
  await vi.waitFor(() => expect(save.disabled).toBe(false))

  await fireEvent.click(save)
  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())

  const [savedTasting, addedPhotos] = vi.mocked(db.putTasting).mock.lastCall ?? []
  expect(addedPhotos).toHaveLength(1)
  expect(addedPhotos?.[0]).toMatchObject({ blob: processed, thumb })
  expect(savedTasting?.sheet?.photoIds).toEqual([addedPhotos?.[0].id])
})

it('shows the photo error even if the detailed sheet was collapsed before processing failed', async () => {
  let rejectPhoto!: (err: Error) => void
  vi.mocked(photoLib.processPhoto).mockReturnValueOnce(new Promise((_resolve, reject) => (rejectPhoto = reject)))

  render(TastingForm, { wineId: 'w1', color: 'red', ondone: () => {} })
  const toggle = screen.getByRole('button', { name: /Detailed tasting sheet/ })
  await fireEvent.click(toggle)

  const input = screen.getByText('Choose from gallery').querySelector('input[type="file"]') as HTMLInputElement
  await fireEvent.change(input, { target: { files: [new File(['bad'], 'corrupt.jpg', { type: 'image/jpeg' })] } })
  await fireEvent.click(toggle)

  rejectPhoto(new Error('decode failed'))
  expect(await screen.findByText('The photo could not be read. Try another one.')).toBeTruthy()
  await fireEvent.click(toggle)
  expect(screen.getByText('The photo could not be read. Try another one.')).toBeTruthy()
})

it('saves a cropped photo in place of the stored one and deletes the old one', async () => {
  const sheet = { ...emptySheet(), photoIds: ['p1', 'p2'] }
  store.tastings = [makeTasting({ sheet })]
  vi.mocked(db.getPhoto).mockImplementation(async (id) => photo(id))
  vi.mocked(photoLib.renderCrop).mockImplementation(async (blob) => blob)
  const cropped = { id: 'c1', blob: new Blob(['crop']) }
  vi.mocked(photoLib.cropPhoto).mockResolvedValue(cropped)
  URL.createObjectURL = () => 'blob:photo'
  URL.revokeObjectURL = () => {}
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone })

  await fireEvent.click(screen.getByRole('button', { name: 'Open photo 1' }))
  const crop = screen.getByRole<HTMLButtonElement>('button', { name: 'Crop' })
  await vi.waitFor(() => expect(crop.disabled).toBe(false))
  await fireEvent.click(crop)
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(false))
  await fireEvent.click(screen.getByRole('button', { name: 'Rotate' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull())
  await fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  const [saved, added, removed] = vi.mocked(db.putTasting).mock.lastCall!
  expect(saved.sheet?.photoIds).toEqual(['c1', 'p2'])
  // jsdom blobs do not survive $state.snapshot, so the photo is matched by id.
  expect(added?.map((p) => p.id)).toEqual(['c1'])
  expect(removed).toEqual(['p1'])
})

it('saves place and people without opening the detailed sheet', async () => {
  const ondone = vi.fn()
  render(TastingForm, { wineId: 'w1', color: 'red', ondone })
  expect(screen.getByRole('button', { name: /Detailed tasting sheet/ }).getAttribute('aria-expanded')).toBe('false')
  await fireEvent.input(screen.getByLabelText('Place'), { target: { value: 'Chez Paul' } })
  await fireEvent.input(screen.getByLabelText('Who was there'), { target: { value: 'Ana' } })

  await fireEvent.click(screen.getByRole('button', { name: 'Save tasting' }))

  await vi.waitFor(() => expect(ondone).toHaveBeenCalledOnce())
  expect(vi.mocked(db.putTasting).mock.lastCall?.[0].sheet).toMatchObject({ place: 'Chez Paul', people: ['Ana'] })
})

it('keeps the detailed sheet closed when editing a tasting with only place and people', async () => {
  store.tastings = [makeTasting({ sheet: { ...emptySheet(), place: 'Chez Paul', people: ['Ana'] } })]
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone: vi.fn() })
  expect(screen.getByRole('button', { name: /Detailed tasting sheet/ }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByLabelText<HTMLInputElement>('Place').value).toBe('Chez Paul')
})

it('opens the detailed sheet when editing a tasting with sheet details', async () => {
  store.tastings = [makeTasting({ sheet: { ...emptySheet(), place: 'Chez Paul', acidity: 'high' } })]
  render(TastingForm, { wineId: 'w1', color: 'red', tasting: store.tastings[0], ondone: vi.fn() })
  expect(screen.getByRole('button', { name: /Detailed tasting sheet/ }).getAttribute('aria-expanded')).toBe('true')
})
