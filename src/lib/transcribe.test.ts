import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPhoto } from './db'
import { labelBase64 } from './photo'
import { transcribePhotos } from './extract'
import { settings } from './settings.svelte'
import { savePhotoTexts, store } from './store.svelte'
import { makeWine } from './testing'
import { transcribeWine } from './transcribe'
import type { Photo } from './types'

vi.mock('./db', () => ({ getPhoto: vi.fn() }))
vi.mock('./extract', () => ({ transcribePhotos: vi.fn() }))
vi.mock('./photo', () => ({ labelBase64: vi.fn(async (blob: Blob) => blob.text()) }))
vi.mock('./settings.svelte', () => ({
  settings: { apiKey: 'key', workspaceId: '', model: 'claude-haiku-5-5' },
  hasApiKey: () => settings.apiKey !== '',
}))
vi.mock('./store.svelte', () => ({ store: { wines: [] }, savePhotoTexts: vi.fn(async () => true), storeGeneration: () => 3 }))

const photos: Record<string, Photo> = {
  front: { id: 'front', blob: new Blob(['front']) },
  back: { id: 'back', blob: new Blob(['back']), text: 'read' },
  side: { id: 'side', blob: new Blob(['side']) },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('navigator', { onLine: true })
  settings.apiKey = 'key'
  store.wines = [makeWine({ id: 'w1', photoIds: ['front', 'back', 'side'] })]
  vi.mocked(getPhoto).mockImplementation(async (id) => photos[id])
  vi.mocked(transcribePhotos).mockResolvedValue({ ok: true, data: { texts: ['MUSAR', ''] } })
})

afterEach(() => vi.unstubAllGlobals())

describe('transcribeWine', () => {
  it('reads the photos without text in one request and fills their text', async () => {
    await transcribeWine('w1')

    expect(transcribePhotos).toHaveBeenCalledTimes(1)
    expect(vi.mocked(transcribePhotos).mock.calls[0][2]).toEqual(['front', 'side'])
    expect(savePhotoTexts).toHaveBeenCalledWith({ front: 'MUSAR', side: '' }, { since: 3, fill: true })
  })

  it('does nothing without a key', async () => {
    settings.apiKey = ''
    await transcribeWine('w1')
    expect(getPhoto).not.toHaveBeenCalled()
    expect(transcribePhotos).not.toHaveBeenCalled()
  })

  it('makes no request when every photo has text', async () => {
    store.wines = [makeWine({ id: 'w1', photoIds: ['back'] })]
    await transcribeWine('w1')
    expect(transcribePhotos).not.toHaveBeenCalled()
  })

  it('leaves the text absent after a failure, and retries on the next call', async () => {
    vi.mocked(transcribePhotos).mockResolvedValueOnce({ ok: false, kind: 'offline' })
    await transcribeWine('w1')
    expect(savePhotoTexts).not.toHaveBeenCalled()

    await transcribeWine('w1')
    expect(transcribePhotos).toHaveBeenCalledTimes(2)
    expect(savePhotoTexts).toHaveBeenCalledTimes(1)
  })

  it('does nothing offline, not even encoding the photos', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await transcribeWine('w1')
    expect(getPhoto).not.toHaveBeenCalled()
    expect(labelBase64).not.toHaveBeenCalled()
  })

  // Each case uses its own photos: the module remembers the unusable ones.
  it.each([
    { name: 'another number of texts', answer: { ok: true as const, data: { texts: ['MUSAR', 'Bekaa'] } } },
    { name: 'a refusal', answer: { ok: false as const, kind: 'refusal' as const } },
    { name: 'an unparseable answer', answer: { ok: false as const, kind: 'unparseable' as const } },
  ])('after $name, saves nothing and sends only photos added since', async ({ name, answer }) => {
    const [a, b] = [`${name}-a`, `${name}-b`]
    photos[a] = { id: a, blob: new Blob([a]) }
    photos[b] = { id: b, blob: new Blob([b]) }
    store.wines = [makeWine({ id: 'w1', photoIds: [a] })]
    vi.mocked(transcribePhotos).mockResolvedValueOnce(answer).mockResolvedValueOnce({ ok: true, data: { texts: ['Bekaa'] } })

    await transcribeWine('w1')
    await transcribeWine('w1')
    expect(savePhotoTexts).not.toHaveBeenCalled()
    expect(transcribePhotos).toHaveBeenCalledTimes(1)

    store.wines = [makeWine({ id: 'w1', photoIds: [a, b] })]
    await transcribeWine('w1')
    expect(vi.mocked(transcribePhotos).mock.calls[1][2]).toEqual([b])
    expect(savePhotoTexts).toHaveBeenCalledWith({ [b]: 'Bekaa' }, { since: 3, fill: true })
  })

  it('runs once at a time per wine, then again for a call made meanwhile', async () => {
    let answer!: (value: Awaited<ReturnType<typeof transcribePhotos>>) => void
    vi.mocked(transcribePhotos).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const first = transcribeWine('w1')
    await vi.waitFor(() => expect(transcribePhotos).toHaveBeenCalledTimes(1))
    await transcribeWine('w1')
    await transcribeWine('w1')
    expect(transcribePhotos).toHaveBeenCalledTimes(1)

    answer({ ok: true, data: { texts: ['MUSAR', ''] } })
    await first
    expect(transcribePhotos).toHaveBeenCalledTimes(2)
  })
})
