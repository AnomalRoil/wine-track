import { flushSync } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from './db'
import * as photoLib from './photo'
import { usePhotoUrl } from './photoUrl.svelte'
import * as storeLib from './store.svelte'
import type { Photo } from './types'

vi.mock('./db', () => ({ getPhoto: vi.fn() }))
vi.mock('./photo', () => ({ makeThumb: vi.fn() }))
vi.mock('./store.svelte', () => ({ saveThumb: vi.fn(), storeGeneration: vi.fn(() => 7) }))

describe('usePhotoUrl', () => {
  let nextUrl = 0
  let createObjectURL: ReturnType<typeof vi.fn>
  let revokeObjectURL: ReturnType<typeof vi.fn>

  beforeEach(() => {
    nextUrl = 0
    vi.mocked(db.getPhoto).mockReset()
    vi.mocked(photoLib.makeThumb).mockReset()
    vi.mocked(storeLib.saveThumb).mockReset().mockResolvedValue()
    createObjectURL = vi.fn(() => `blob:test-${++nextUrl}`)
    revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads a photo and revokes its object URL on teardown', async () => {
    const blob = new Blob(['img'], { type: 'image/jpeg' })
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', blob })

    let state!: { readonly url: string | null }
    const stop = $effect.root(() => {
      state = usePhotoUrl(() => 'p1')
    })

    await vi.waitFor(() => expect(state.url).toBe('blob:test-1'))
    expect(createObjectURL).toHaveBeenCalledWith(blob)

    stop()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-1')
  })

  it('generates and caches a thumbnail when thumb option is enabled', async () => {
    const blob = new Blob(['full'], { type: 'image/jpeg' })
    const thumb = new Blob(['thumb'], { type: 'image/jpeg' })
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', blob })
    vi.mocked(photoLib.makeThumb).mockResolvedValue(thumb)

    let state!: { readonly url: string | null }
    const stop = $effect.root(() => {
      state = usePhotoUrl(() => 'p1', { thumb: true })
    })

    await vi.waitFor(() => expect(state.url).toBe('blob:test-1'))
    expect(photoLib.makeThumb).toHaveBeenCalledWith(blob)
    expect(storeLib.saveThumb).toHaveBeenCalledWith({ id: 'p1', blob, thumb }, 7)
    expect(createObjectURL).toHaveBeenCalledWith(thumb)

    stop()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-1')
  })

  it('reuses an existing stored thumbnail without regenerating', async () => {
    const blob = new Blob(['full'], { type: 'image/jpeg' })
    const thumb = new Blob(['cached-thumb'], { type: 'image/jpeg' })
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', blob, thumb })

    let state!: { readonly url: string | null }
    const stop = $effect.root(() => {
      state = usePhotoUrl(() => 'p1', { thumb: true })
    })

    await vi.waitFor(() => expect(state.url).toBe('blob:test-1'))
    expect(photoLib.makeThumb).not.toHaveBeenCalled()
    expect(storeLib.saveThumb).not.toHaveBeenCalled()
    expect(createObjectURL).toHaveBeenCalledWith(thumb)
    stop()
  })

  it('ignores stale resolves when photoId changes before getPhoto settles', async () => {
    let resolveFirst!: (p: Photo | undefined) => void
    let resolveSecond!: (p: Photo | undefined) => void
    vi.mocked(db.getPhoto)
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveSecond = r)))

    let id = $state<string | null>('p1')
    let state!: { readonly url: string | null }
    const stop = $effect.root(() => {
      state = usePhotoUrl(() => id)
    })
    flushSync()

    flushSync(() => {
      id = 'p2'
    })

    resolveSecond({ id: 'p2', blob: new Blob(['second']) })
    await vi.waitFor(() => expect(state.url).toBe('blob:test-1'))

    // Late resolve from p1 must neither overwrite state.url nor leak an object URL.
    resolveFirst({ id: 'p1', blob: new Blob(['first']) })
    await new Promise((r) => setTimeout(r, 10))

    expect(state.url).toBe('blob:test-1')
    expect(createObjectURL).toHaveBeenCalledTimes(1)

    stop()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-1')
  })

  it('does not create an object URL if torn down before getPhoto settles', async () => {
    let resolvePhoto!: (p: Photo | undefined) => void
    vi.mocked(db.getPhoto).mockImplementationOnce(() => new Promise((r) => (resolvePhoto = r)))

    let state!: { readonly url: string | null }
    const stop = $effect.root(() => {
      state = usePhotoUrl(() => 'p1')
    })
    flushSync()

    stop()
    resolvePhoto({ id: 'p1', blob: new Blob(['late']) })
    await new Promise((r) => setTimeout(r, 10))

    expect(state.url).toBeNull()
    expect(createObjectURL).not.toHaveBeenCalled()
  })
})
