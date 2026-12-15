import { fireEvent, render, screen } from '@testing-library/svelte'
import { flushSync } from 'svelte'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getPhoto, putPhotos } from '../lib/db'
import { cropPhoto, renderCrop } from '../lib/photo'
import { savePhotoTexts, store } from '../lib/store.svelte'
import { deferred, makeWine } from '../lib/testing'
import type { Photo } from '../lib/types'
import PhotoStrip from './PhotoStrip.svelte'
import PhotoViewer from './PhotoViewer.svelte'

vi.mock('../lib/db')
vi.mock('../lib/photo', async (original) => ({
  ...(await original<typeof import('../lib/photo')>()),
  renderCrop: vi.fn(async (blob: Blob) => blob),
  cropPhoto: vi.fn(),
}))

// jsdom has neither PointerEvent nor layout.
class FakePointerEvent extends MouseEvent {
  pointerId: number
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init)
    this.pointerId = init.pointerId ?? 0
  }
}

let rect = { width: 400, height: 800 }
let urls = 0

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(renderCrop).mockImplementation(async (blob: Blob) => blob)
  vi.stubGlobal('PointerEvent', FakePointerEvent)
  rect = { width: 400, height: 800 }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ left: 0, top: 0, x: 0, y: 0, right: rect.width, bottom: rect.height, ...rect, toJSON: () => {} }) as DOMRect,
  )
  urls = 0
  URL.createObjectURL = () => `blob:${++urls}`
  URL.revokeObjectURL = () => {}
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const photo = (id: string): Photo => ({ id, blob: new Blob([id]) })
const loadAll = async (id: string) => photo(id)
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const stage = () => document.querySelector<HTMLElement>('.stage')!
const image = () => document.querySelector<HTMLImageElement>('.stage img')
const transform = () => image()!.style.transform
const fileInput = (label: string) => screen.getByLabelText<HTMLInputElement>(label, { selector: 'input[type=file]' })
const picture = new File(['x'], 'x.jpg', { type: 'image/jpeg' })

/** Center-relative points of the 400 × 800 stage, as client coordinates. */
const at = (x: number, y: number) => ({ clientX: 200 + x, clientY: 400 + y })

async function drag(from: { x: number; y: number }, to: { x: number; y: number }, pointerId = 1) {
  await fireEvent.pointerDown(stage(), { pointerId, ...at(from.x, from.y) })
  await fireEvent.pointerMove(stage(), { pointerId, ...at(to.x, to.y) })
  await fireEvent.pointerUp(stage(), { pointerId, ...at(to.x, to.y) })
}

async function tap(x: number, y: number) {
  await drag({ x, y }, { x, y })
}

it('zooms in and out on a double tap and pans only while zoomed', async () => {
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {} })
  await vi.waitFor(() => expect(image()).not.toBeNull())

  await tap(0, 0)
  await tap(0, 0)
  expect(transform()).toBe('translate(0px, 0px) scale(2.5)')

  await drag({ x: 0, y: 0 }, { x: -100, y: 50 })
  expect(transform()).toBe('translate(-100px, 50px) scale(2.5)')
  expect(screen.getByText('1 of 2')).toBeTruthy()

  await tap(0, 0)
  await tap(0, 0)
  expect(transform()).toBe('translate(0px, 0px) scale(1)')
})

it('swipes between photos while unzoomed', async () => {
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {} })
  await vi.waitFor(() => expect(image()).not.toBeNull())

  await drag({ x: 100, y: 0 }, { x: -100, y: 10 })
  expect(screen.getByText('2 of 2')).toBeTruthy()
  await drag({ x: -100, y: 0 }, { x: 100, y: 0 })
  expect(screen.getByText('1 of 2')).toBeTruthy()
})

it('pinches to zoom and keeps panning when one finger lifts', async () => {
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {} })
  await vi.waitFor(() => expect(image()).not.toBeNull())

  await fireEvent.pointerDown(stage(), { pointerId: 1, ...at(-50, 0) })
  await fireEvent.pointerDown(stage(), { pointerId: 2, ...at(50, 0) })
  await fireEvent.pointerMove(stage(), { pointerId: 2, ...at(150, 0) })
  expect(transform()).toBe('translate(50px, 0px) scale(2)')

  await fireEvent.pointerUp(stage(), { pointerId: 1, ...at(-50, 0) })
  await fireEvent.pointerMove(stage(), { pointerId: 2, ...at(-50, 0) })
  await fireEvent.pointerUp(stage(), { pointerId: 2, ...at(-50, 0) })
  expect(transform()).toBe('translate(-150px, 0px) scale(2)')
  expect(screen.getByText('1 of 2')).toBeTruthy()
})

it('moves a pan back on screen when the window turns', async () => {
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {} })
  await vi.waitFor(() => expect(image()).not.toBeNull())
  await tap(0, 300)
  await tap(0, 300)
  await drag({ x: 0, y: 0 }, { x: 0, y: -2000 })
  expect(transform()).toBe('translate(0px, -600px) scale(2.5)')

  rect = { width: 800, height: 300 }
  window.innerWidth = 800
  window.innerHeight = 300
  await fireEvent(window, new Event('resize'))
  flushSync()

  // A 400 × 800 image fitted in 800 × 300 is 150 wide and 300 tall; at 2.5 it overflows by 225 above and below.
  expect(transform()).toBe('translate(0px, -225px) scale(2.5)')
})

it('offers no crop until the photo shown is loaded, and none of the previous photo', async () => {
  const loads: Record<string, (p: Photo | undefined) => void> = {}
  const load = (id: string) => new Promise<Photo | undefined>((resolve) => (loads[id] = resolve))
  render(PhotoViewer, { ids: ['a', 'b'], load, onclose: () => {}, oncrop: vi.fn() })
  loads.a(photo('a'))
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))

  await fireEvent.click(button('Next photo'))
  expect(button('Crop').disabled).toBe(true)
  expect(image()).toBeNull()
  loads.b(undefined)
  await Promise.resolve()
  expect(button('Crop').disabled).toBe(true)
})

it('saves a crop under the photo it was made from', async () => {
  const oncrop = vi.fn()
  const cropped = { id: 'a2', blob: new Blob(['crop']) }
  vi.mocked(cropPhoto).mockResolvedValue(cropped)
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {}, oncrop })
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))

  await vi.waitFor(() => expect(oncrop).toHaveBeenCalledWith('a', cropped))
})

it('drops a crop still encoding when Escape closes the editor', async () => {
  const oncrop = vi.fn()
  let encoded!: (p: Photo) => void
  vi.mocked(cropPhoto).mockReturnValue(new Promise((resolve) => (encoded = resolve)))
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {}, oncrop })
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))
  await fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull())
  await fireEvent.click(button('Next photo'))

  encoded({ id: 'a2', blob: new Blob(['crop']) })
  await new Promise((resolve) => setTimeout(resolve))
  expect(oncrop).not.toHaveBeenCalled()
})

it('keeps the crop open when saving it fails', async () => {
  vi.mocked(cropPhoto).mockResolvedValue({ id: 'a2', blob: new Blob(['crop']) })
  const oncrop = vi.fn(async () => false)
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {}, oncrop })
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))

  await vi.waitFor(() => expect(oncrop).toHaveBeenCalled())
  expect(button('Apply')).toBeTruthy()
})

it('drags a corner of the crop without redrawing the image', async () => {
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {}, oncrop: vi.fn() })
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  const drawn = urls
  const handle = document.querySelector<HTMLElement>('.handle.se')!
  const hole = document.querySelector<HTMLElement>('.rect')!

  await fireEvent.pointerDown(handle, { pointerId: 1, clientX: 400, clientY: 800 })
  await fireEvent.pointerMove(hole, { pointerId: 1, clientX: 300, clientY: 600 })
  await fireEvent.pointerMove(hole, { pointerId: 1, clientX: 200, clientY: 400 })
  await fireEvent.pointerUp(hole, { pointerId: 1 })
  expect([hole.style.width, hole.style.height]).toEqual(['50%', '50%'])

  await fireEvent.pointerDown(hole, { pointerId: 1, clientX: 100, clientY: 100 })
  await fireEvent.pointerMove(hole, { pointerId: 1, clientX: 200, clientY: 300 })
  await fireEvent.pointerUp(hole, { pointerId: 1 })
  expect([hole.style.left, hole.style.top]).toEqual(['25%', '25%'])
  expect(urls).toBe(drawn)
})

it('opens no viewer by itself after the last photo was removed from it', async () => {
  const { rerender } = render(PhotoStrip, { ids: ['a'], onremove: () => {} })
  await fireEvent.click(button('Open photo 1'))
  expect(screen.getByRole('dialog')).toBeTruthy()

  await rerender({ ids: [] })
  await rerender({ ids: ['b'] })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('shows the text read on the photo, and saves an edit as typed', async () => {
  const ontext = vi.fn(async () => true)
  const load = async (id: string): Promise<Photo> => ({ ...photo(id), ...(id === 'a' ? { text: 'MUSAR\nBekaa' } : {}) })
  render(PhotoViewer, { ids: ['a', 'b'], load, onclose: () => {}, ontext })
  const text = await screen.findByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(text.value).toBe('MUSAR\nBekaa'))

  await fireEvent.input(text, { target: { value: 'MUSAR\nBekaa Valley ' } })
  await fireEvent.keyDown(text, { key: 'ArrowRight' })
  expect(screen.getByText('1 of 2')).toBeTruthy()
  await fireEvent.change(text)
  expect(ontext).toHaveBeenCalledWith('a', 'MUSAR\nBekaa Valley ')

  await fireEvent.click(button('Next photo'))
  await vi.waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('Text on the label').placeholder).toBe('Not read yet.'))
  expect(screen.getByLabelText<HTMLTextAreaElement>('Text on the label').value).toBe('')
  expect(ontext).toHaveBeenCalledTimes(1)
})

it('tells when an edited text could not be saved', async () => {
  render(PhotoViewer, { ids: ['a'], load: async (id: string) => ({ ...photo(id), text: '' }), onclose: () => {}, ontext: async () => false })
  const text = await screen.findByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(text.placeholder).toBe('No text found on this photo.'))
  await fireEvent.input(text, { target: { value: 'typed' } })
  await fireEvent.change(text)
  expect(await screen.findByText('The text could not be saved. Try again.')).toBeTruthy()
})

it('shows no text without a way to save it', async () => {
  render(PhotoViewer, { ids: ['a'], load: async (id: string) => ({ ...photo(id), text: 'MUSAR' }), onclose: () => {} })
  await vi.waitFor(() => expect(image()).not.toBeNull())
  expect(screen.queryByLabelText('Text on the label')).toBeNull()
})

it('saves the text typed when the photo changes without the textarea losing focus', async () => {
  const ontext = vi.fn(async () => true)
  const { rerender } = render(PhotoViewer, { ids: ['a', 'b', 'c'], load: loadAll, onclose: () => {}, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())

  await fireEvent.input(field(), { target: { value: 'swiped' } })
  await drag({ x: 100, y: 0 }, { x: -100, y: 10 })
  expect(screen.getByText('2 of 3')).toBeTruthy()
  await vi.waitFor(() => expect(ontext).toHaveBeenCalledWith('a', 'swiped'))

  await vi.waitFor(() => expect(field()).toBeTruthy())
  await fireEvent.input(field(), { target: { value: 'removed' } })
  await rerender({ ids: ['a', 'c'] })
  await vi.waitFor(() => expect(ontext).toHaveBeenCalledWith('b', 'removed'))
  expect(ontext).toHaveBeenCalledTimes(2)
})

it('keeps a text whose save failed after a swipe, and shows it with the error on its photo', async () => {
  const ontext = vi.fn(async () => false)
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {}, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())

  await fireEvent.input(field(), { target: { value: 'typed' } })
  await fireEvent.click(button('Next photo'))
  await vi.waitFor(() => expect(ontext).toHaveBeenCalledWith('a', 'typed'))
  await vi.waitFor(() => expect(screen.getByText('2 of 2')).toBeTruthy())
  expect(screen.queryByText('The text could not be saved. Try again.')).toBeNull()

  await fireEvent.click(button('Previous photo'))
  await vi.waitFor(() => expect(field().value).toBe('typed'))
  expect(screen.getByText('The text could not be saved. Try again.')).toBeTruthy()
})

it.each(['Close', 'Escape'])('waits for the text to save before closing with %s, and stays open with the error when it fails', async (how) => {
  const onclose = vi.fn()
  const ontext = vi.fn(async () => false)
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())
  await fireEvent.input(field(), { target: { value: 'typed' } })
  const close = () => (how === 'Close' ? fireEvent.click(button('Close')) : fireEvent.keyDown(field(), { key: 'Escape' }))

  await close()
  expect(await screen.findByText('The text could not be saved. Try again.')).toBeTruthy()
  expect(field().value).toBe('typed')
  expect(onclose).not.toHaveBeenCalled()

  await close()
  await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1))
})

it('closes once the text is saved, saving it once', async () => {
  const onclose = vi.fn()
  const ontext = vi.fn(async () => true)
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())
  await fireEvent.input(field(), { target: { value: 'typed' } })

  fireEvent.change(field())
  await fireEvent.click(button('Close'))
  await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1))
  expect(ontext).toHaveBeenCalledTimes(1)
})

it('shows a text saved while the photo is open, and crops with it', async () => {
  const stored: Record<string, Photo> = { a: photo('a') }
  vi.mocked(getPhoto).mockImplementation(async (id) => stored[id])
  vi.mocked(putPhotos).mockImplementation(async (photos) => photos.forEach((p) => (stored[p.id] = p)))
  store.wines = [makeWine({ id: 'w1', photoIds: ['a'] })]
  const oncrop = vi.fn()
  vi.mocked(cropPhoto).mockResolvedValue({ id: 'a2', blob: new Blob(['crop']) })
  render(PhotoViewer, { ids: ['a'], load: async (id: string) => stored[id], onclose: () => {}, oncrop, ontext: async () => true })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field().placeholder).toBe('Not read yet.'))

  expect(await savePhotoTexts({ a: 'MUSAR' }, { fill: true })).toBe(true)
  await vi.waitFor(() => expect(field().value).toBe('MUSAR'))
  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))
  await vi.waitFor(() => expect(oncrop).toHaveBeenCalledWith('a', { id: 'a2', blob: expect.any(Blob), text: 'MUSAR' }))
})

it('keeps a text being typed when another is saved for the photo', async () => {
  const stored: Record<string, Photo> = { a: photo('a') }
  vi.mocked(getPhoto).mockImplementation(async (id) => stored[id])
  vi.mocked(putPhotos).mockImplementation(async (photos) => photos.forEach((p) => (stored[p.id] = p)))
  store.wines = [makeWine({ id: 'w1', photoIds: ['a'] })]
  render(PhotoViewer, { ids: ['a'], load: async (id: string) => stored[id], onclose: () => {}, ontext: async () => true })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())
  await fireEvent.input(field(), { target: { value: 'typed' } })

  await savePhotoTexts({ a: 'MUSAR' }, { fill: true })
  await new Promise((resolve) => setTimeout(resolve))
  expect(field().value).toBe('typed')
})

it('crops with a text whose save failed, and retries it no more on the photo replaced', async () => {
  const ontext = vi.fn(async (_id: string, _text: string) => false)
  const onclose = vi.fn()
  // As the callers do, the ids change before the crop is saved.
  const oncrop = vi.fn(async () => {
    rerender({ ids: ['a2'] })
    await new Promise((resolve) => setTimeout(resolve))
  })
  vi.mocked(cropPhoto).mockResolvedValue({ id: 'a2', blob: new Blob(['crop']) })
  const load = async (id: string): Promise<Photo> => ({ ...photo(id), text: 'MUSAR' })
  const { rerender } = render(PhotoViewer, { ids: ['a'], load, onclose, oncrop, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field().value).toBe('MUSAR'))
  await fireEvent.input(field(), { target: { value: 'MUSAR Bekaa' } })
  await fireEvent.change(field())
  expect(await screen.findByText('The text could not be saved. Try again.')).toBeTruthy()

  await fireEvent.click(button('Crop'))
  await vi.waitFor(() => expect(button('Apply').disabled).toBe(false))
  await fireEvent.click(button('Rotate'))
  await fireEvent.click(button('Apply'))
  await vi.waitFor(() => expect(oncrop).toHaveBeenCalledWith('a', { id: 'a2', blob: expect.any(Blob), text: 'MUSAR Bekaa' }))
  await vi.waitFor(() => expect(field().value).toBe('MUSAR'))
  await fireEvent.click(button('Close'))
  await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1))
  expect(ontext.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1)
})

it('closes once a photo whose text failed to save is removed', async () => {
  const ontext = vi.fn(async (_id: string, _text: string) => false)
  const onclose = vi.fn()
  const { rerender } = render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose, ontext })
  const field = () => screen.getByLabelText<HTMLTextAreaElement>('Text on the label')
  await vi.waitFor(() => expect(field()).toBeTruthy())
  await fireEvent.input(field(), { target: { value: 'typed' } })
  await fireEvent.change(field())
  expect(await screen.findByText('The text could not be saved. Try again.')).toBeTruthy()

  rerender({ ids: ['b'] })
  await vi.waitFor(() => expect(field().value).toBe(''))
  await fireEvent.click(button('Close'))
  await vi.waitFor(() => expect(onclose).toHaveBeenCalledTimes(1))
  expect(ontext.mock.calls.every(([id]) => id === 'a')).toBe(true)
})

it('offers adding and replacing only when the caller saves them', async () => {
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {}, oncrop: vi.fn() })
  for (const label of ['Take picture', 'Add picture', 'Replace']) expect(screen.queryByLabelText(label)).toBeNull()
})

it('tells when a picked photo could not be added, and stays on the photo shown', async () => {
  const onadd = vi.fn(async () => null)
  render(PhotoViewer, { ids: ['a', 'b'], start: 1, load: loadAll, onclose: () => {}, onadd })
  const input = fileInput('Add picture')
  const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' })
  await fireEvent.change(input, { target: { files: [file] } })

  expect(await screen.findByText('The photo could not be added. Try again.')).toBeTruthy()
  expect(onadd).toHaveBeenCalledWith(file)
  expect(screen.getByText('2 of 2')).toBeTruthy()
})

it('adds a picture taken with the camera', async () => {
  const onadd = vi.fn(async () => 'c')
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {}, onadd })
  const input = fileInput('Take picture')
  expect(input.getAttribute('capture')).toBe('environment')
  await fireEvent.change(input, { target: { files: [picture] } })
  expect(onadd).toHaveBeenCalledWith(picture)
})

it('holds the viewer on its photo while a picked file is saved', async () => {
  const add = deferred<string | null>()
  const ontext = vi.fn(async () => true)
  render(PhotoViewer, { ids: ['a', 'b', 'c'], start: 1, load: loadAll, onclose: () => {}, onadd: () => add.promise, onreplace: vi.fn(), onremove: vi.fn(), oncover: vi.fn(), oncrop: vi.fn(), ontext })
  const text = await screen.findByLabelText<HTMLTextAreaElement>('Text on the label')
  await fireEvent.change(fileInput('Add picture'), { target: { files: [picture] } })

  for (const name of ['Previous photo', 'Next photo', 'Make cover', 'Crop', 'Remove']) expect(button(name).disabled).toBe(true)
  for (const label of ['Take picture', 'Add picture', 'Replace']) expect(fileInput(label).disabled).toBe(true)
  expect(text.readOnly).toBe(true)
  await fireEvent.keyDown(window, { key: 'ArrowRight' })
  await drag({ x: 100, y: 0 }, { x: -100, y: 0 })
  expect(screen.getByText('2 of 3')).toBeTruthy()

  add.resolve(null)
  await vi.waitFor(() => expect(button('Crop').disabled).toBe(false))
  expect(text.readOnly).toBe(false)
  expect(button('Next photo').disabled).toBe(false)
})

it('saves the text typed before replacing, so a failed replace keeps it', async () => {
  const replace = deferred<string | null>()
  const ontext = vi.fn(async () => true)
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {}, onreplace: () => replace.promise, ontext })
  const text = await screen.findByLabelText<HTMLTextAreaElement>('Text on the label')
  await fireEvent.input(text, { target: { value: 'MUSAR' } })
  await fireEvent.change(fileInput('Replace'), { target: { files: [picture] } })
  await vi.waitFor(() => expect(ontext).toHaveBeenCalledWith('a', 'MUSAR'))

  replace.resolve(null)
  expect(await screen.findByText('The photo could not be replaced. Try again.')).toBeTruthy()
  expect(text.value).toBe('MUSAR')
})

it('clears a pick error once another photo is shown', async () => {
  render(PhotoViewer, { ids: ['a', 'b'], load: loadAll, onclose: () => {}, onreplace: async () => null })
  await fireEvent.change(fileInput('Replace'), { target: { files: [picture] } })
  expect(await screen.findByText('The photo could not be replaced. Try again.')).toBeTruthy()

  await fireEvent.click(button('Next photo'))
  expect(screen.queryByText('The photo could not be replaced. Try again.')).toBeNull()
})

it('disables adding and replacing when the caller asks', async () => {
  render(PhotoViewer, { ids: ['a'], load: loadAll, onclose: () => {}, onadd: vi.fn(), onreplace: vi.fn(), pickDisabled: true })
  for (const label of ['Take picture', 'Add picture', 'Replace']) expect(fileInput(label).disabled).toBe(true)
})
