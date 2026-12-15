import { beforeAll, expect, it, vi } from 'vitest'
import { check, initCheck } from './check.svelte'
import { checkWine, type CheckAnswer } from './checkAi'
import { newCheck, startRun } from './checkRun'
import * as db from './db'
import { store } from './store.svelte'
import { makeWine } from './testing'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))
vi.mock('./checkAi', async (original) => ({ ...(await original<typeof import('./checkAi')>()), checkWine: vi.fn() }))

/** Frees the lock the other window holds, granting it to this window's waiting request. */
let otherCloses = () => {}
const request = vi.fn((_: string, options: LockOptions | ((lock: Lock | null) => unknown), task?: (lock: Lock | null) => unknown) => {
  if (typeof options === 'function') return new Promise((resolve) => (otherCloses = () => resolve(options({} as Lock))))
  return Promise.resolve(task!(null))
})

const answer = { grapes: { grapes: [], confidence: 'unknown', sourceUrl: null }, issues: [] } as unknown as CheckAnswer
const wines = () => [makeWine({ id: 'a', name: 'A' }), makeWine({ id: 'b', name: 'B' })]

beforeAll(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request } })
  vi.mocked(checkWine).mockResolvedValue({ ok: true, data: answer })
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.putCellars).mockResolvedValue()
  vi.mocked(db.getCheck).mockResolvedValue(startRun(newCheck(1), ['a', 'b'], 'all', 'claude-sonnet-5-5', 2))
  store.loaded = true
  store.wines = wines()
  await initCheck()
})

it('leaves the check alone while another window has it', async () => {
  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  store.wines = [makeWine({ id: 'a', name: 'A', vintage: 2018 }), makeWine({ id: 'b', name: 'B' })]
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(check.elsewhere).toBe(true)
  expect(check.state).toBeNull()
  expect(db.getCheck).not.toHaveBeenCalled()
  expect(db.putCheck).not.toHaveBeenCalled()
  expect(checkWine).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(2)
})

it('takes the check over once the other window closes, reading it and the wines, then running it', async () => {
  vi.mocked(db.loadAll).mockResolvedValue({ wines: wines(), tastings: [], cellars: [], movements: [], racks: [], placements: [] })
  otherCloses()
  await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done', done: ['a', 'b'] }))
  expect(check.elsewhere).toBe(false)
  expect(store.wines[0].vintage).toBe(wines()[0].vintage)
  expect(vi.mocked(db.getCheck).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(checkWine).mock.invocationCallOrder[0])
  expect(checkWine).toHaveBeenCalledTimes(2)
  expect(db.putCheck).toHaveBeenCalled()
})
