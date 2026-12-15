import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { check, initCheck } from './check.svelte'
import { checkWine, type CheckAnswer } from './checkAi'
import { newCheck, startRun, wineHash, type CheckState } from './checkRun'
import * as db from './db'
import { store } from './store.svelte'
import { makeWine } from './testing'
import type { Wine } from './types'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))
vi.mock('./checkAi', async (original) => ({ ...(await original<typeof import('./checkAi')>()), checkWine: vi.fn() }))

let visibility: DocumentVisibilityState = 'visible'

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

let released = false
const request = vi.fn((_: string, _options: LockOptions, task: (lock: Lock | null) => Promise<unknown>) => {
  const held = task({} as Lock)
  held.finally(() => (released = true)).catch(() => {})
  return held
})

const answer = { grapes: { grapes: [], confidence: 'unknown', sourceUrl: null }, issues: [] } as unknown as CheckAnswer
const wines = () => [makeWine({ id: 'a', name: 'A', vintage: 2015 }), makeWine({ id: 'b', name: 'B' })]

/** A check that answered for `a` as it is in `wines`, with `b` left in the queue. */
function partial(wines: Wine[], status: 'paused' | 'stopped'): CheckState {
  const state = startRun(newCheck(1), ['a', 'b'], 'all', 'claude-sonnet-5-5', 2)
  return { ...state, checked: { a: { hash: wineHash(wines[0], []), checkedAt: 3, answer } }, run: { ...state.run!, status, queue: ['b'], done: ['a'] } }
}

function loads(wines: Wine[]) {
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [], movements: [], racks: [], placements: [] })
}

beforeAll(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request } })
  store.loaded = true
  store.wines = wines()
  loads(store.wines)
  vi.mocked(db.getCheck).mockResolvedValue(partial(store.wines, 'paused'))
  await initCheck()
})

beforeEach(() => {
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.putCellars).mockResolvedValue()
  vi.mocked(checkWine).mockResolvedValue({ ok: true, data: answer })
  visibility = 'visible'
})

it('takes the check lock at startup, then reads the check, without reading the wines again', () => {
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0][1]).toEqual({ ifAvailable: true })
  expect(vi.mocked(db.getCheck).mock.invocationCallOrder[0]).toBeGreaterThan(request.mock.invocationCallOrder[0])
  expect(check.state!.run).toMatchObject({ status: 'paused', queue: ['b'] })
  expect(check.elsewhere).toBe(false)
  expect(db.loadAll).not.toHaveBeenCalled()
})

it('keeps the check lock while hidden', async () => {
  setVisibility('hidden')
  setVisibility('visible')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(released).toBe(false)
  expect(request).toHaveBeenCalledTimes(1)
})

it('reads the wines again when back in view, and requeues a checked wine another window edited', async () => {
  check.state = partial(store.wines, 'stopped')
  loads([makeWine({ id: 'a', name: 'A', vintage: 2018 }), makeWine({ id: 'b', name: 'B' })])
  setVisibility('hidden')
  setVisibility('visible')
  await vi.waitFor(() => expect(store.wines[0].vintage).toBe(2018))
  await vi.waitFor(() => expect(check.state!.run).toMatchObject({ queue: ['b', 'a'], done: [] }))
  expect(checkWine).not.toHaveBeenCalled()
})
