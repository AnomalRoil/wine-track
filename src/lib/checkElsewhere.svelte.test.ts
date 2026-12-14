import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { check, initCheck, pauseCheck, resumeCheck } from './check.svelte'
import { checkWine } from './checkAi'
import { newCheck, startRun, wineHash, type CheckState } from './checkRun'
import * as db from './db'
import { savePhotoTexts, store } from './store.svelte'
import { makeWine } from './testing'
import type { Wine } from './types'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))
vi.mock('./checkAi', async (original) => ({ ...(await original<typeof import('./checkAi')>()), checkWine: vi.fn() }))

let visibility: DocumentVisibilityState = 'visible'
/** Grants the lock this window waits for, as when the window running the check closes. */
let release = () => {}

const wines = () => [makeWine({ id: 'a', name: 'A', vintage: 2015, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })]

/** A running check that answered for `a` as it is in `wines`. */
function running(wines: Wine[]): CheckState {
  const state = startRun(newCheck(1), ['a', 'b'], 'all', 'claude-sonnet-5-5', 2)
  return { ...state, checked: { a: { hash: wineHash(wines[0]), checkedAt: 3, answer: {} as never } }, run: { ...state.run!, queue: ['b'], done: ['a'] } }
}

function loads(wines: Wine[]) {
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [], movements: [], racks: [], placements: [] })
}

beforeAll(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.stubGlobal('navigator', {
    ...navigator,
    onLine: true,
    locks: {
      request: (_: string, options: LockOptions | (() => Promise<void>), task?: (lock: Lock | null) => Promise<void>) => {
        if (typeof options !== 'function') return Promise.resolve(task!(null))
        return new Promise<void>((resolve) => (release = () => resolve(options())))
      },
    },
  })
  store.loaded = true
  store.wines = wines()
  vi.mocked(db.getCheck).mockResolvedValue(running(store.wines))
  await initCheck()
})

beforeEach(() => {
  vi.mocked(db.putCheck).mockReset()
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.putCellars).mockResolvedValue()
  vi.mocked(checkWine).mockResolvedValue({ ok: true, data: {} as never })
  visibility = 'visible'
})

describe('a window while another runs the check', () => {
  it('shows the check without running or saving it', async () => {
    expect(check.elsewhere).toBe(true)
    expect(check.state!.run).toMatchObject({ status: 'running', queue: ['b'] })
    pauseCheck()
    resumeCheck()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(check.state!.run!.status).toBe('running')
    expect(checkWine).not.toHaveBeenCalled()
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('never saves the check when its wines change', async () => {
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', text: 'old' } as Awaited<ReturnType<typeof db.getPhoto>>)
    vi.mocked(db.putPhotos).mockResolvedValue()
    store.wines = [makeWine({ id: 'a', name: 'A', vintage: 2018, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })]
    expect(await savePhotoTexts({ p1: 'new' })).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(check.state!.run).toMatchObject({ queue: ['b'], done: ['a'] })
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('reads the wines and the check again when it comes into view', async () => {
    const later = [...wines(), makeWine({ id: 'c', name: 'C' })]
    loads(later)
    vi.mocked(db.getCheck).mockResolvedValue({ ...running(later), run: { ...running(later).run!, queue: [], done: ['a', 'b'], status: 'done' } })
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(check.state!.run!.status).toBe('done'))
    expect(store.wines.map((w) => w.id)).toEqual(['a', 'b', 'c'])
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('reads the check again on focus', async () => {
    loads(wines())
    vi.mocked(db.getCheck).mockResolvedValue(undefined)
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(check.state).toBeNull())
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('takes the check over once the other window closes', async () => {
    loads(wines())
    vi.mocked(db.getCheck).mockResolvedValue(running(wines()))
    release()
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done', done: ['a', 'b'] }))
    expect(check.elsewhere).toBe(false)
    expect(checkWine).toHaveBeenCalledTimes(1)
    expect(db.putCheck).toHaveBeenCalled()
  })
})
