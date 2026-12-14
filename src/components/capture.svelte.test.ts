import { fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { extractFromLabel, lookupAging, lookupGrapes, type AgingLookup, type GrapeLookup, type Result, type LabelRead } from '../lib/extract'
import { findLwin, matchLwin, searchLwin } from '../lib/lwinData.svelte'
import * as db from '../lib/db'
import { labelBase64, processPhoto } from '../lib/photo'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import { makeWine } from '../lib/testing'
import { transcribeWine } from '../lib/transcribe'
import type { Wine } from '../lib/types'
import CaptureFlow from './CaptureFlow.svelte'

vi.mock('../lib/db')
vi.mock('../lib/transcribe')
vi.mock('../lib/lwinData.svelte', async (original) => ({
  ...(await original<typeof import('../lib/lwinData.svelte')>()),
  initLwin: vi.fn(async () => {}),
  checkRemote: vi.fn(async () => {}),
  searchLwin: vi.fn(async () => []),
  matchLwin: vi.fn(async () => [[]]),
  findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)),
}))
vi.mock('../lib/photo', async (original) => ({
  ...(await original<typeof import('../lib/photo')>()),
  processPhoto: vi.fn(),
  labelBase64: vi.fn(async () => 'jpeg'),
  makeThumb: vi.fn(async (blob: Blob) => blob),
}))
vi.mock('../lib/extract', async (original) => ({
  ...(await original<typeof import('../lib/extract')>()),
  extractFromLabel: vi.fn(),
  lookupGrapes: vi.fn(),
  lookupAging: vi.fn(),
}))

const label: LabelRead = {
  name: 'Chablis',
  producer: 'Dauvissat',
  vintage: 2020,
  grapes: ['Chardonnay'],
  appellation: null,
  site: null,
  designation: null,
  region: 'Chablis',
  country: 'France',
  color: 'white',
  volumeCl: 150,
  texts: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  settings.locale = 'en'
  settings.apiKey = ''
  Object.assign(store, { wines: [], tastings: [], cellars: [{ id: 'home', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] })
  URL.createObjectURL = () => 'blob:photo'
  URL.revokeObjectURL = () => {}
})

/** Opens the capture form on a photo, then adds a key so the label can be read from the form. */
async function formWithPhoto(onsaved: (wine: Wine) => void = () => {}) {
  vi.mocked(processPhoto).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }))
  render(CaptureFlow, { onsaved, photo: new File(['jpeg'], 'label.jpg') })
  await screen.findByRole('button', { name: 'Read the label' })
  settings.apiKey = 'key'
  let answer: (result: Result<LabelRead>) => void = () => {}
  vi.mocked(extractFromLabel).mockReturnValue(new Promise((resolve) => (answer = resolve)))
  return { answer: (result: Result<LabelRead>) => answer(result) }
}

const name = () => document.querySelector<HTMLInputElement>('#name')!
const activeColor = () => document.querySelector('#color-chips .active')?.textContent?.trim()

it('Reading the label keeps the form and its chosen color', async () => {
  const { answer } = await formWithPhoto()
  await fireEvent.click(screen.getByRole('button', { name: 'Red' }))
  const details = document.querySelector('details.aging') as HTMLDetailsElement
  details.open = true
  const input = name()

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  const reading = screen.getByRole('button', { name: 'Reading the label…' }) as HTMLButtonElement
  expect(reading.disabled).toBe(true)
  expect(name()).toBe(input)

  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  expect(name()).toBe(input)
  expect(activeColor()).toBe('Red')
  expect((document.querySelector('#size') as HTMLSelectElement).value).toBe('150')
  expect(details.open).toBe(true)
})

it('Reading the label fills the appellation apart from the region', async () => {
  const { answer } = await formWithPhoto()
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: { ...label, appellation: 'Chablis Premier Cru', region: 'Burgundy' } })

  await waitFor(() => expect(name().value).toBe('Chablis'))
  expect(screen.getByLabelText<HTMLInputElement>('Appellation').value).toBe('Chablis Premier Cru')
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Burgundy')
})

it('Reading the label keeps the grape being typed', async () => {
  const { answer } = await formWithPhoto()
  await fireEvent.input(document.querySelector('#grape-input')!, { target: { value: 'Syrah' } })

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: label })

  await waitFor(() => expect(name().value).toBe('Chablis'))
  expect(document.querySelector<HTMLInputElement>('#grape-input')!.value).toBe('Syrah')
  expect(screen.queryByRole('button', { name: 'Remove Chardonnay' })).toBeNull()
  expect(activeColor()).toBe('White')
})

it('Reading the label leaves a grape being typed whole', async () => {
  const { answer } = await formWithPhoto()
  const grape = document.querySelector<HTMLInputElement>('#grape-input')!
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  await fireEvent.input(grape, { target: { value: 'Cabernet Sau' } })
  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))

  await fireEvent.input(grape, { target: { value: 'Cabernet Sauvignon' } })
  await fireEvent.keyDown(grape, { key: 'Enter' })
  screen.getByRole('button', { name: 'Remove Cabernet Sauvignon' })
  expect(screen.queryByRole('button', { name: 'Remove Cabernet Sau' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove Chardonnay' })).toBeNull()
})

it('Reading the label fills the fields a picked LWIN wine left empty', async () => {
  const { answer } = await formWithPhoto()
  const wine = { lwin: '1066553', producer: '', label: 'Chablis', country: '', region: '', subRegion: '', colour: '', subType: '', firstVintage: null, finalVintage: null, site: '', designation: '' }
  vi.mocked(searchLwin).mockResolvedValue([{ wine, score: 1 }])
  await fireEvent.input(name(), { target: { value: 'Chab' } })
  await fireEvent.click(await screen.findByRole('button', { name: /^Chablis/ }))
  expect(activeColor()).toBe('Red')

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: { ...label, name: 'Other' } })

  await waitFor(() => expect(activeColor()).toBe('White'))
  expect(name().value).toBe('Chablis')
  expect(document.querySelector<HTMLInputElement>('#producer')!.value).toBe('Dauvissat')
  expect(document.querySelector<HTMLInputElement>('#country')!.value).toBe('France')
})

it('Picking another LWIN wine clears the site and designation the first one gave', async () => {
  await formWithPhoto()
  const base = { producer: 'Comte Armand', country: 'France', region: 'Burgundy', subRegion: 'Pommard', colour: 'Red', subType: 'Still', firstVintage: null, finalVintage: null }
  const rugiens = { ...base, lwin: '1', label: 'Pommard 1er Cru, Les Rugiens', site: 'Les Rugiens', designation: 'AOP' }
  const village = { ...base, lwin: '2', label: 'Pommard', site: '', designation: '' }
  vi.mocked(searchLwin).mockResolvedValue([{ wine: rugiens, score: 1 }, { wine: village, score: 0.9 }])
  vi.mocked(findLwin).mockImplementation(async (codes) => codes.map((c) => (c === '1' ? rugiens : null)))
  const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!.value

  await fireEvent.input(name(), { target: { value: 'Pomm' } })
  await fireEvent.click(await screen.findByRole('button', { name: /Les Rugiens/ }))
  expect([field('site'), field('designation')]).toEqual(['Les Rugiens', 'AOP'])

  await fireEvent.input(name(), { target: { value: 'Pomm' } })
  await fireEvent.click((await screen.findAllByRole('button', { name: /^Comte Armand, Pommard/ })).find((b) => !b.textContent!.includes('Rugiens'))!)
  await waitFor(() => expect(name().value).toBe('Pommard'))
  expect([field('site'), field('designation')]).toEqual(['', ''])
})

it('A grape lookup answering after the label read changed the wine is dropped', async () => {
  const { answer } = await formWithPhoto()
  let found: (result: Result<GrapeLookup>) => void = () => {}
  vi.mocked(lookupGrapes).mockReturnValue(new Promise((resolve) => (found = resolve)))
  await fireEvent.input(document.querySelector('#producer')!, { target: { value: 'Dauvissat' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Look up grapes online' }))

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  found({ ok: true, data: { grapes: [{ name: 'Merlot', percent: null }], confidence: 'printed-source', sourceUrl: null } })
  await new Promise((resolve) => setTimeout(resolve))

  expect((screen.getByRole('button', { name: 'Look up grapes online' }) as HTMLButtonElement).disabled).toBe(false)
  screen.getByRole('button', { name: 'Remove Chardonnay' })
  expect(screen.queryByRole('button', { name: 'Remove Merlot' })).toBeNull()
})

it('The grape lookup waits for the label read', async () => {
  await formWithPhoto()
  await fireEvent.input(name(), { target: { value: 'Les Clos' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))

  const lookup = screen.getByRole('button', { name: 'Look up grapes online' }) as HTMLButtonElement
  expect(lookup.disabled).toBe(true)
})

it('A grape lookup answering during the label read is dropped', async () => {
  const { answer } = await formWithPhoto()
  let found: (result: Result<GrapeLookup>) => void = () => {}
  vi.mocked(lookupGrapes).mockReturnValue(new Promise((resolve) => (found = resolve)))
  await fireEvent.input(document.querySelector('#producer')!, { target: { value: 'Dauvissat' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Look up grapes online' }))

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  found({ ok: true, data: { grapes: [{ name: 'Merlot', percent: null }], confidence: 'printed-source', sourceUrl: null } })
  await new Promise((resolve) => setTimeout(resolve))
  expect(screen.queryByRole('button', { name: 'Remove Merlot' })).toBeNull()

  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  screen.getByRole('button', { name: 'Remove Chardonnay' })
})

it('A drinking-window lookup answering during the label read is dropped, and waits for it', async () => {
  const { answer } = await formWithPhoto()
  let found: (result: Result<AgingLookup>) => void = () => {}
  vi.mocked(lookupAging).mockReturnValue(new Promise((resolve) => (found = resolve)))
  await fireEvent.input(document.querySelector('#producer')!, { target: { value: 'Dauvissat' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Look up online' }))

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  found({
    ok: true,
    data: { drinkFrom: 2030, peakFrom: null, peakUntil: null, drinkUntil: null, servingMinC: null, servingMaxC: null, decantMinutes: null, profile: null, source: 'typical', sourceUrl: null },
  })
  await new Promise((resolve) => setTimeout(resolve))
  expect(document.querySelector<HTMLInputElement>('#aging-drinkFrom')!.value).toBe('')
  expect((screen.getByRole('button', { name: 'Look up online' }) as HTMLButtonElement).disabled).toBe(true)

  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  expect((screen.getByRole('button', { name: 'Look up online' }) as HTMLButtonElement).disabled).toBe(false)
})

it('Saving waits for the label read', async () => {
  const onsaved = vi.fn()
  const { answer } = await formWithPhoto(onsaved)
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))

  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(false)
  await fireEvent.submit(save.form!)
  await new Promise((resolve) => setTimeout(resolve))
  expect(onsaved).not.toHaveBeenCalled()

  answer({ ok: true, data: label })
  await waitFor(() => expect(save.disabled).toBe(false))
  await fireEvent.click(save)
  await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'Chablis' })))
  // Its photos are read in the background if the label read left any unread.
  expect(transcribeWine).toHaveBeenCalledExactlyOnceWith(onsaved.mock.calls[0][0].id)
})

it('Reading the label offers no match once an LWIN wine is linked', async () => {
  const { answer } = await formWithPhoto()
  const wine = { lwin: '1066553', producer: 'Dauvissat', label: 'Chablis', country: 'France', region: '', subRegion: '', colour: 'white', subType: '', firstVintage: null, finalVintage: null, site: '', designation: '' }
  vi.mocked(searchLwin).mockResolvedValue([{ wine, score: 1 }])
  vi.mocked(matchLwin).mockResolvedValue([[{ wine, score: 1 }]])
  await fireEvent.input(name(), { target: { value: 'Chab' } })
  await fireEvent.click(await screen.findByRole('button', { name: /^Dauvissat/ }))

  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: label })
  await waitFor(() => expect(activeColor()).toBe('White'))
  await new Promise((resolve) => setTimeout(resolve))

  expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
})

it('A photo that cannot be read shows an error and frees Save', async () => {
  await formWithPhoto()
  vi.mocked(labelBase64).mockRejectedValueOnce(new Error('NotReadableError'))
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))

  await screen.findByText('Extraction failed: NotReadableError')
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)
})

it('A photo that cannot be read before extraction opens the form with an error', async () => {
  settings.apiKey = 'key'
  vi.mocked(processPhoto).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }))
  vi.mocked(labelBase64).mockRejectedValueOnce(new Error('NotReadableError'))
  render(CaptureFlow, { onsaved: () => {}, photo: new File(['jpeg'], 'label.jpg') })

  await screen.findByText('Extraction failed: NotReadableError')
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)
})

/** Types a wine the collection has, with `photoIds`, and one bottle, and saves to get the duplicate offered. */
async function offerDuplicate(photoIds: string[] = []) {
  store.wines = [makeWine({ name: 'Les Clos', producer: 'Dauvissat', vintage: null, photoIds })]
  await fireEvent.input(name(), { target: { value: 'Les Clos' } })
  await fireEvent.input(document.querySelector('#producer')!, { target: { value: 'Dauvissat' } })
  await fireEvent.input(document.querySelector('#qty')!, { target: { value: '1' } })
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  return screen.getByRole('button', { name: 'Add the bottles to it' }) as HTMLButtonElement
}

it('The duplicate waits for the label read, which keeps the typed wine', async () => {
  const { answer } = await formWithPhoto()
  const addTo = await offerDuplicate()
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  expect(addTo.disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'Save as a new wine' }) as HTMLButtonElement).disabled).toBe(true)

  answer({ ok: true, data: { ...label, name: 'Other', producer: 'Other', vintage: null, volumeCl: null } })
  await waitFor(() => expect(addTo.disabled).toBe(false))
  expect(addTo.isConnected).toBe(true)
  expect(name().value).toBe('Les Clos')
})

it('The label read waits for adding to the duplicate', async () => {
  const onsaved = vi.fn()
  await formWithPhoto(onsaved)
  const addTo = await offerDuplicate()
  let written: () => void = () => {}
  vi.mocked(db.putWine).mockReturnValue(new Promise((resolve) => (written = resolve)))
  await fireEvent.click(addTo)

  const readLabel = screen.getByRole('button', { name: 'Read the label' }) as HTMLButtonElement
  await waitFor(() => expect(readLabel.disabled).toBe(true))
  await fireEvent.click(readLabel)
  expect(extractFromLabel).not.toHaveBeenCalled()

  written()
  await waitFor(() => expect(onsaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1', photoIds: [expect.any(String)] })))
  expect(store.movements).toHaveLength(1)
  expect(transcribeWine).toHaveBeenCalledExactlyOnceWith('w1')
})

/** Starts a capture with a key on `front`, its label read held until the test answers it. */
async function readingFront() {
  settings.apiKey = 'key'
  vi.mocked(processPhoto).mockImplementation(async (file) => new Blob([await file.text()], { type: 'image/jpeg' }))
  vi.mocked(labelBase64).mockImplementation(async (blob) => blob.text())
  const answers: ((result: Result<LabelRead>) => void)[] = []
  vi.mocked(extractFromLabel).mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  render(CaptureFlow, { onsaved: () => {}, photo: new File(['front'], 'front.jpg') })
  await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(1))
  return answers
}

const backLabelInput = () => screen.getByText('Add back label').querySelector<HTMLInputElement>('input[type=file]')!

it('Reads a single photo right away', async () => {
  await readingFront()
  expect(vi.mocked(extractFromLabel).mock.calls[0][2]).toEqual(['front'])
})

it('Reads the front and back labels in one request once the back is taken', async () => {
  const answers = await readingFront()
  const front = vi.mocked(extractFromLabel).mock.calls[0][3]!
  expect(front.aborted).toBe(false)
  const input = backLabelInput()
  await fireEvent.click(input)
  expect(front.aborted).toBe(true)
  answers[0]({ ok: true, data: { ...label, name: 'Front only' } })
  await fireEvent.change(input, { target: { files: [new File(['back'], 'back.jpg')] } })

  await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(2))
  expect(vi.mocked(extractFromLabel).mock.calls[1][2]).toEqual(['front', 'back'])
  expect(name()).toBeNull()
  answers[1]({ ok: true, data: { ...label, texts: ['CHABLIS\nDauvissat', ''] } })
  await waitFor(() => expect(name().value).toBe('Chablis'))

  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(db.putWine).toHaveBeenCalled())
  const [wine, photos] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual(photos!.map((p) => p.id))
  expect(await Promise.all(photos!.map((p) => p.blob.text()))).toEqual(['front', 'back'])
  expect(photos!.map((p) => p.text)).toEqual(['CHABLIS\nDauvissat', ''])
})

it('Sends the text already read with a new read, and keeps it', async () => {
  const answers = await readingFront()
  answers[0]({ ok: true, data: { ...label, texts: ['FRONT'] } })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  const add = screen.getByText('Add picture').querySelector<HTMLInputElement>('input[type=file]')!
  await fireEvent.change(add, { target: { files: [new File(['back'], 'back.jpg')] } })
  await fireEvent.click(await screen.findByRole('button', { name: 'Read the label' }))

  await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(2))
  expect(vi.mocked(extractFromLabel).mock.calls[1][4]).toEqual(['FRONT', ''])
  answers[1]({ ok: true, data: { ...label, texts: ['other', 'BACK'] } })
  await waitFor(() => expect(document.querySelector('.read-label')).toBeNull())
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(db.putWine).toHaveBeenCalled())
  expect(vi.mocked(db.putWine).mock.calls[0][1]!.map((p) => p.text)).toEqual(['FRONT', 'BACK'])
})

it('Reads the front alone when no back label is taken', async () => {
  const answers = await readingFront()
  const input = backLabelInput()
  await fireEvent.click(input)
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))

  await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(2))
  expect(vi.mocked(extractFromLabel).mock.calls[1][2]).toEqual(['front'])
  answers[1]({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
})

it('Offers to read the label again once another photo is added in the form', async () => {
  const answers = await readingFront()
  answers[0]({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  expect(screen.queryByRole('button', { name: 'Read the label' })).toBeNull()

  const add = screen.getByText('Add picture').querySelector<HTMLInputElement>('input[type=file]')!
  await fireEvent.change(add, { target: { files: [new File(['back'], 'back.jpg')] } })

  await screen.findByRole('button', { name: 'Read the label' })
  expect(screen.getAllByRole('button', { name: /^Open photo/ })).toHaveLength(2)
})

/** Opens a manual Just tasted capture of `wine` with a sheet photo still being resized. */
async function tastedWithSlowPhoto(wine: string, onsaved: (wine: Wine) => void) {
  let resize: (blob: Blob) => void = () => {}
  vi.mocked(processPhoto).mockReturnValue(new Promise((resolve) => (resize = resolve)))
  render(CaptureFlow, { onsaved })
  await fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Just tasted' }))
  await fireEvent.input(name(), { target: { value: wine } })
  await fireEvent.input(document.querySelector('#producer')!, { target: { value: 'Dauvissat' } })
  await fireEvent.click(screen.getByRole('button', { name: /Detailed tasting sheet/ }))
  return { resize: (blob: Blob) => resize(blob) }
}

async function addSheetPhoto() {
  const input = screen.getByText('Choose from gallery').querySelector('input[type="file"]') as HTMLInputElement
  await fireEvent.change(input, { target: { files: [new File(['raw'], 'glass.jpg', { type: 'image/jpeg' })] } })
}

it('Saving a just tasted wine waits for its sheet photo and keeps it', async () => {
  const onsaved = vi.fn()
  const { resize } = await tastedWithSlowPhoto('Other', onsaved)
  await addSheetPhoto()

  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  await fireEvent.submit(save.form!)
  await new Promise((resolve) => setTimeout(resolve))
  expect(onsaved).not.toHaveBeenCalled()

  resize(new Blob(['glass'], { type: 'image/jpeg' }))
  await waitFor(() => expect(save.disabled).toBe(false))
  await fireEvent.click(save)

  await waitFor(() => expect(onsaved).toHaveBeenCalled())
  const [, tasting, photos] = vi.mocked(db.putWineTasting).mock.lastCall!
  expect(photos).toHaveLength(1)
  expect(tasting.sheet?.photoIds).toEqual([photos[0].id])
})

it('Adding the tasting to a duplicate waits for its sheet photo and keeps it', async () => {
  store.wines = [makeWine({ name: 'Les Clos', producer: 'Dauvissat', vintage: null })]
  const onsaved = vi.fn()
  const { resize } = await tastedWithSlowPhoto('Les Clos', onsaved)
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  const addTo = screen.getByRole('button', { name: 'Add the tasting to it' }) as HTMLButtonElement
  await addSheetPhoto()

  expect(addTo.disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'Save as a new wine' }) as HTMLButtonElement).disabled).toBe(true)
  await fireEvent.click(addTo)
  await new Promise((resolve) => setTimeout(resolve))
  expect(db.putTasting).not.toHaveBeenCalled()

  resize(new Blob(['glass'], { type: 'image/jpeg' }))
  await waitFor(() => expect(addTo.disabled).toBe(false))
  await fireEvent.click(addTo)

  await waitFor(() => expect(onsaved).toHaveBeenCalled())
  const [tasting, added] = vi.mocked(db.putTasting).mock.lastCall!
  expect(tasting).toMatchObject({ wineId: 'w1', sheet: { photoIds: [added!.at(0)!.id] } })
  expect(store.movements).toEqual([])
})

it('A sheet photo resized after Cancel does not block the next capture', async () => {
  const { resize } = await tastedWithSlowPhoto('Other', vi.fn())
  await addSheetPhoto()
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  resize(new Blob(['glass'], { type: 'image/jpeg' }))
  await new Promise((resolve) => setTimeout(resolve))

  await fireEvent.click(screen.getByRole('button', { name: 'Enter manually' }))
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)
})

it('Just tasted keeps the front and back labels on the wine', async () => {
  const answers = await readingFront()
  const input = backLabelInput()
  await fireEvent.click(input)
  await fireEvent.change(input, { target: { files: [new File(['back'], 'back.jpg')] } })
  await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(2))
  answers[1]({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  await fireEvent.click(screen.getByRole('button', { name: 'Just tasted' }))

  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(db.putWineTasting).toHaveBeenCalled())
  const [wine, tasting, photos] = vi.mocked(db.putWineTasting).mock.calls[0]
  expect(wine.photoIds).toEqual(photos.map((p) => p.id))
  expect(await Promise.all(photos.map((p) => p.blob.text()))).toEqual(['front', 'back'])
  expect(tasting.wineId).toBe(wine.id)
  expect(db.putWine).not.toHaveBeenCalled()
})

it('Adding the tasting to a duplicate appends the label photos to it', async () => {
  store.wines = [makeWine({ name: 'Chablis', producer: 'Dauvissat', vintage: 2020, sizeCl: 150, photoIds: ['old'] })]
  const answers = await readingFront()
  answers[0]({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  await fireEvent.click(screen.getByRole('button', { name: 'Just tasted' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  await fireEvent.click(await screen.findByRole('button', { name: 'Add the tasting to it' }))
  await waitFor(() => expect(db.putTasting).toHaveBeenCalled())
  const [wine, added, movements] = vi.mocked(db.putWine).mock.calls[0]
  expect(wine.photoIds).toEqual(['old', added![0].id])
  expect(movements).toEqual([])
  expect(vi.mocked(db.putTasting).mock.calls[0][0].wineId).toBe('w1')
})

it('Sends the text read on the labels with the grape and window lookups', async () => {
  const { answer } = await formWithPhoto()
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: { ...label, texts: ['Chablis 1er Cru\nVaillons'] } })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  vi.mocked(lookupGrapes).mockResolvedValue({ ok: false, kind: 'offline' })
  vi.mocked(lookupAging).mockResolvedValue({ ok: false, kind: 'offline' })

  await fireEvent.click(screen.getByRole('button', { name: 'Look up grapes online' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Look up online' }))

  await waitFor(() => expect(lookupAging).toHaveBeenCalledOnce())
  expect(vi.mocked(lookupGrapes).mock.calls[0][3]).toEqual(['Chablis 1er Cru\nVaillons'])
  expect(vi.mocked(lookupAging).mock.calls[0][3]).toEqual(['Chablis 1er Cru\nVaillons'])
})

it('Adding to a full duplicate says how many photos will not fit and keeps its own', async () => {
  const six = ['1', '2', '3', '4', '5', '6']
  store.wines = [makeWine({ name: 'Chablis', producer: 'Dauvissat', vintage: 2020, sizeCl: 150, photoIds: six })]
  const onsaved = vi.fn()
  const { answer } = await formWithPhoto(onsaved)
  await fireEvent.click(screen.getByRole('button', { name: 'Read the label' }))
  answer({ ok: true, data: label })
  await waitFor(() => expect(name().value).toBe('Chablis'))
  await fireEvent.click(screen.getByRole('button', { name: 'Add to my cellar' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('1 of your photos does not fit and will not be added: a wine keeps at most 6 photos.')).toBeTruthy()
  await fireEvent.click(screen.getByRole('button', { name: 'Add the bottles to it' }))
  await waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(onsaved.mock.calls[0][0].photoIds).toEqual(six)
  expect(vi.mocked(db.putWine).mock.calls[0][1]).toEqual([])
})

it('Turns off the back label at the limit while reading, stating the limit without asking to remove one', async () => {
  await readingFront()
  for (const n of [1, 2, 3, 4, 5]) {
    await fireEvent.change(backLabelInput(), { target: { files: [new File([`back${n}`], 'back.jpg')] } })
    await waitFor(() => expect(extractFromLabel).toHaveBeenCalledTimes(n + 1))
  }

  expect(backLabelInput().disabled).toBe(true)
  expect(screen.getByText('A wine keeps at most 6 photos.')).toBeTruthy()
  expect(screen.queryByText(/Remove one/)).toBeNull()
})

const addPicture = () => screen.getByText('Add picture').querySelector<HTMLInputElement>('input[type=file]')!
const preparing = () => screen.queryAllByRole('img', { name: 'Preparing picture…' })

/** Picks one more photo in the form, its resize held until the test calls the returned function. */
async function slowPhoto(): Promise<() => void> {
  let resize: (blob: Blob) => void = () => {}
  vi.mocked(processPhoto).mockReturnValueOnce(new Promise((resolve) => (resize = resolve)))
  await fireEvent.change(addPicture(), { target: { files: [new File(['back'], 'back.jpg')] } })
  return () => resize(new Blob(['back'], { type: 'image/jpeg' }))
}

it('Turns Save into a spinner while a photo is resized', async () => {
  const onsaved = vi.fn()
  await formWithPhoto(onsaved)
  const resize = await slowPhoto()
  const save = document.querySelector<HTMLButtonElement>('button[type=submit]')!

  expect(save.disabled).toBe(true)
  expect(preparing()).toHaveLength(1)
  expect(save.contains(preparing()[0])).toBe(true)

  resize()
  await waitFor(() => expect(save.disabled).toBe(false))
  expect(preparing()).toEqual([])
  await fireEvent.input(name(), { target: { value: 'Other' } })
  await fireEvent.click(save)
  await waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(onsaved.mock.calls[0][0].photoIds).toHaveLength(2)
})

it('Holds the duplicate buttons while a photo is resized, counting it among those that will not fit', async () => {
  const onsaved = vi.fn()
  await formWithPhoto(onsaved)
  const addTo = await offerDuplicate(['1', '2', '3', '4', '5'])
  expect(screen.queryByText(/does not fit/)).toBeNull()
  const resize = await slowPhoto()

  expect(addTo.isConnected).toBe(true)
  expect(addTo.disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Save as a new wine/ }).disabled).toBe(true)
  expect(preparing().length).toBeGreaterThanOrEqual(2)
  expect(screen.getByText('1 of your photos does not fit and will not be added: a wine keeps at most 6 photos.')).toBeTruthy()

  resize()
  await waitFor(() => expect(addTo.disabled).toBe(false))
  expect(screen.getByText('1 of your photos does not fit and will not be added: a wine keeps at most 6 photos.')).toBeTruthy()
})

it('Says how many photos were not added when the duplicate filled up after the warning', async () => {
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  const onsaved = vi.fn()
  await formWithPhoto(onsaved)
  const addTo = await offerDuplicate()
  store.wines[0] = { ...store.wines[0], photoIds: ['1', '2', '3', '4', '5', '6'] }

  await fireEvent.click(addTo)
  await waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(alert).toHaveBeenCalledExactlyOnceWith('1 photo was not added: a wine keeps at most 6 photos.')
  alert.mockRestore()
})
