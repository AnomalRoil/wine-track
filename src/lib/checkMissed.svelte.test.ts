import { beforeAll, expect, it, vi } from 'vitest'
import { check, initCheck } from './check.svelte'
import { newCheck, wineHash } from './checkRun'
import * as db from './db'
import { savePhotoTexts, store } from './store.svelte'
import { makeWine } from './testing'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request: (_: string, _options: LockOptions, task: (lock: Lock | null) => unknown) => task({} as Lock) } })
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.getPhoto).mockImplementation(async (id) => ({ id, text: 'old' }) as Awaited<ReturnType<typeof db.getPhoto>>)
  vi.mocked(db.putPhotos).mockResolvedValue()
  vi.mocked(db.loadAll).mockImplementation(async () => ({ wines: store.wines, tastings: [], cellars: [], movements: [], racks: [], placements: [] }))
  vi.mocked(db.putCellars).mockResolvedValue()
  store.wines = [makeWine({ id: 'a', photoIds: ['p1'] }), makeWine({ id: 'b', photoIds: ['p2'] }), makeWine({ id: 'c', photoIds: ['p3'] })]
  store.loaded = true
})

it('marks stale the answers whose photo text changed while the check could not be read', async () => {
  const current = (id: string) => ({ hash: wineHash(store.wines.find((w) => w.id === id)!), checkedAt: 3, answer: {} as never })
  vi.mocked(db.getCheck).mockRejectedValueOnce(new Error('blocked'))
  vi.mocked(db.getCheck).mockResolvedValue({ ...newCheck(8), checked: { a: current('a'), b: current('b'), c: current('c') } })
  void initCheck()
  await vi.waitFor(() => expect(db.getCheck).toHaveBeenCalledTimes(1))
  expect(await savePhotoTexts({ p1: 'new' })).toBe(true)
  const other = new BroadcastChannel('wine-track-check')
  other.postMessage(['p2'])
  other.close()
  await new Promise((resolve) => setTimeout(resolve, 20))
  window.dispatchEvent(new Event('focus'))
  await vi.waitFor(() => expect(check.state?.checked).toMatchObject({ a: { hash: '' }, b: { hash: '' } }))
  expect(check.state!.checked.c.hash).not.toBe('')
})
