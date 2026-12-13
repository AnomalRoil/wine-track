import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPhoto } from './db'
import { processPhoto } from './photo'
import { PhotoDraft, photoTexts } from './photoDraft.svelte'

vi.mock('./db', () => ({ getPhoto: vi.fn() }))

const resize = async (file: File) => new Blob([await file.text()], { type: 'image/jpeg' })

vi.mock('./photo', () => ({
  processPhoto: vi.fn(),
  makeThumb: vi.fn(async () => new Blob(['thumb'])),
}))

const file = (name: string) => new File([name], `${name}.jpg`, { type: 'image/jpeg' })

/** Holds each resize until the test releases it with the text of the resized photo. */
function heldResizes() {
  const held: ((text: string) => void)[] = []
  vi.mocked(processPhoto).mockImplementation(() => new Promise((resolve) => held.push((text) => resolve(new Blob([text])))))
  return held
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(processPhoto).mockImplementation(resize)
})

async function texts(draft: PhotoDraft): Promise<string[]> {
  return Promise.all(draft.added().map((p) => p.blob.text()))
}

describe('PhotoDraft', () => {
  it('appends photos after the stored ones', async () => {
    const draft = new PhotoDraft(['stored'])
    await draft.add(file('back'))

    expect(draft.ids).toHaveLength(2)
    expect(draft.ids[0]).toBe('stored')
    expect(await texts(draft)).toEqual(['back'])
  })

  it('keeps the pick order when a later photo resizes first', async () => {
    const held = heldResizes()
    const draft = new PhotoDraft()
    const front = draft.add(file('front'))
    const back = draft.add(file('back'))
    held[1]('back')
    held[0]('front')
    await Promise.all([front, back])

    expect(await texts(draft)).toEqual(['front', 'back'])
  })

  it('stops at six photos, counting those being resized', async () => {
    heldResizes()
    const draft = new PhotoDraft(['1', '2', '3', '4', '5'])
    void draft.add(file('a'))
    expect(draft.full).toBe(true)
    void draft.add(file('b'))
    expect(processPhoto).toHaveBeenCalledTimes(1)
  })

  it('reports an unreadable photo and blocks the change until dismissed', async () => {
    vi.mocked(processPhoto).mockRejectedValueOnce(new Error('decode'))
    const draft = new PhotoDraft(['stored'])
    await draft.add(file('bad'))

    expect(draft.failed).toBe(true)
    expect(draft.ids).toEqual(['stored'])
    await expect(draft.change(['stored'])).rejects.toThrow()
    draft.dismiss()
    expect(await draft.change(['stored'])).toBeUndefined()
  })

  it('waits for photos being resized before giving the change', async () => {
    const held = heldResizes()
    const draft = new PhotoDraft(['stored'])
    void draft.add(file('new'))
    const change = draft.change(['stored'])
    held[0]('new')

    const got = await change
    expect(got?.photoIds).toEqual(['stored', got?.added[0].id])
  })

  it('makes a photo the cover and removes another', async () => {
    const draft = new PhotoDraft(['a', 'b', 'c'])
    draft.cover('c')
    draft.remove('a')

    expect(await draft.change(['a', 'b', 'c'])).toEqual({ photoIds: ['c', 'b'], added: [] })
  })

  it('puts a recropped photo in place of the old one', async () => {
    const draft = new PhotoDraft(['a', 'b'])
    const cropped = { id: 'a2', blob: new Blob(['crop']), original: new Blob(['a']), crop: { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 as const } }
    draft.crop('a', cropped)
    draft.crop('a2', { ...cropped, id: 'a3' })

    expect(draft.ids).toEqual(['a3', 'b'])
    expect(Object.keys(draft.pending)).toEqual(['a3'])
  })

  it('drops photos still resizing on reset', async () => {
    const held = heldResizes()
    const draft = new PhotoDraft()
    const pending = draft.add(file('late'))
    draft.reset()
    held[0]('late')
    await pending

    expect(draft.ids).toEqual([])
    expect(draft.processing).toBe(0)
  })

  it('fills the text of photos not stored yet, keeping text they have', async () => {
    const draft = new PhotoDraft(['stored'])
    await draft.add(file('front'))
    await draft.add(file('back'))
    const [front, back] = draft.ids.slice(1)
    draft.setText(back, 'typed')
    draft.fillTexts({ [front]: 'MUSAR', [back]: 'read', stored: 'ignored', gone: 'ignored' })

    expect(draft.pending[front].text).toBe('MUSAR')
    expect(draft.pending[back].text).toBe('typed')
    expect(draft.setText('stored', 'x')).toBe(false)
  })

  it('reads texts from the form, else from the stored photos, in display order', async () => {
    vi.mocked(getPhoto).mockImplementation(async (id) => (id === 'stored' ? { id, blob: new Blob(), text: 'Bekaa' } : id === 'broken' ? Promise.reject(new Error('db')) : undefined))
    const draft = new PhotoDraft(['stored', 'broken', 'missing'])
    await draft.add(file('front'))
    draft.setText(draft.ids[3], 'MUSAR')
    draft.cover(draft.ids[3])

    expect(await draft.texts()).toEqual(['MUSAR', 'Bekaa', undefined, undefined])
    expect(await photoTexts([])).toEqual([])
  })
})
