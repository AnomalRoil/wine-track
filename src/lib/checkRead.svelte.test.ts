import { beforeAll, expect, it, vi } from 'vitest'
import { check, initCheck, startCheck } from './check.svelte'
import { newCheck } from './checkRun'
import * as db from './db'
import { store } from './store.svelte'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))

let released = false
const request = vi.fn((_: string, _options: LockOptions, task: (lock: Lock | null) => Promise<unknown>) => {
  const held = task({} as Lock)
  held.finally(() => (released = true)).catch(() => {})
  return held
})

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request } })
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.getCheck).mockRejectedValueOnce(new Error('blocked'))
  store.loaded = true
  void initCheck()
})

it('keeps the lock and saves nothing while the saved check cannot be read', async () => {
  await vi.waitFor(() => expect(db.getCheck).toHaveBeenCalledTimes(1))
  await startCheck()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(released).toBe(false)
  expect(db.putCheck).not.toHaveBeenCalled()
  expect(check.state).toBeNull()
})

it('reads the saved check again once the app is shown', async () => {
  vi.mocked(db.getCheck).mockResolvedValue(newCheck(7))
  window.dispatchEvent(new Event('focus'))
  await vi.waitFor(() => expect(check.state).toEqual(newCheck(7)))
  expect(released).toBe(false)
  await startCheck()
  expect(db.putCheck).toHaveBeenCalledTimes(1)
})
