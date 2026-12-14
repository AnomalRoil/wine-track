import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from './ai'
import { applyRows, check, initCheck, resumeCheck, wineReviews } from './check.svelte'
import { checkWine, type CheckAnswer } from './checkAi'
import { newCheck, startRun, wineHash, type CheckState, type Run } from './checkRun'
import * as db from './db'
import type { ReviewRow } from './details'
import { savePhotoTexts, store } from './store.svelte'
import { makeWine } from './testing'

vi.mock('./db')
vi.mock('./lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))
vi.mock('./checkAi', async (original) => ({ ...(await original<typeof import('./checkAi')>()), checkWine: vi.fn() }))

const answer = (issues: CheckAnswer['issues'] = []): CheckAnswer => ({
  grapes: { grapes: [], confidence: 'unknown', sourceUrl: null },
  region: null,
  appellation: null,
  site: null,
  designation: null,
  country: null,
  color: 'unknown',
  aging: { drinkFrom: null, peakFrom: null, peakUntil: null, drinkUntil: null, servingMinC: null, servingMaxC: null, decantMinutes: null, source: 'none', sourceUrl: null },
  issues,
})
const ok: Result<CheckAnswer> = { ok: true, data: answer() }

let visibility: DocumentVisibilityState = 'visible'

function setVisibility(next: DocumentVisibilityState) {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

/** A check whose run covers `done` and `queue`, with `status`. */
function withRun(status: Run['status'], queue: string[], done: string[] = [], checked: CheckState['checked'] = {}): CheckState {
  const state = startRun(newCheck(1), [...done, ...queue], 'all', 'claude-sonnet-5-5', 2)
  return { ...state, checked, run: { ...state.run!, status, queue, done } }
}

beforeAll(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.mocked(db.getCheck).mockResolvedValue(undefined)
  store.loaded = true
  await initCheck()
})

beforeEach(() => {
  vi.mocked(db.getCheck).mockResolvedValue(undefined)
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.getPhoto).mockResolvedValue(undefined)
  vi.mocked(checkWine).mockReset()
  vi.mocked(checkWine).mockResolvedValue(ok)
  visibility = 'visible'
  store.wines = [makeWine({ id: 'a', name: 'A', vintage: 2015, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })]
  check.finished = false
  check.state = null
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Claude pass', () => {
  it('leaves a wine whose call the background cut off in the queue, and checks it on return', async () => {
    vi.mocked(checkWine).mockImplementationOnce(async () => {
      setVisibility('hidden')
      return { ok: false, kind: 'offline' }
    })
    check.state = withRun('paused', ['a', 'b'])
    resumeCheck()
    await vi.waitFor(() => expect(checkWine).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'running', queue: ['a', 'b'], failed: [] }))
    setVisibility('visible')
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done', done: ['a', 'b'], failed: [] }))
    expect(checkWine).toHaveBeenCalledTimes(3)
  })

  it('resumes a run the connection stopped once back online', async () => {
    check.state = { ...withRun('stopped', ['a']), run: { ...withRun('stopped', ['a']).run!, stopReason: 'offline' } }
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done', done: ['a'] }))
  })

  it('stops when its progress cannot be saved, without announcing the end', async () => {
    vi.mocked(db.putCheck).mockRejectedValue(new Error('quota'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    check.state = withRun('paused', ['a', 'b'])
    resumeCheck()
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'stopped', stopReason: 'storage' }))
    expect(checkWine).toHaveBeenCalledTimes(1)
    expect(check.finished).toBe(false)
  })

  it('shows the end notification from the service worker when allowed', async () => {
    const showNotification = vi.fn(async () => {})
    vi.stubGlobal(
      'Notification',
      class {
        static permission = 'granted'
        constructor() {
          throw new TypeError('Illegal constructor')
        }
      },
    )
    vi.stubGlobal('navigator', { ...navigator, onLine: true, serviceWorker: { getRegistration: async () => ({ showNotification }) } })
    check.state = withRun('paused', ['a'])
    resumeCheck()
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledWith('The collection check is done.', { tag: 'check' }))
    expect(check.finished).toBe(true)
  })

  it('keeps in the queue a wine another window added before starting the check', async () => {
    vi.mocked(db.putCheck).mockClear()
    const added = makeWine({ id: 'c', name: 'C' })
    vi.mocked(db.loadAll).mockResolvedValue({ wines: [...$state.snapshot(store.wines), added], tastings: [], cellars: [], movements: [], racks: [], placements: [] })
    vi.mocked(db.putCellars).mockResolvedValue()
    vi.mocked(db.getCheck).mockResolvedValue(withRun('paused', ['c', 'a']))
    const other = new BroadcastChannel('wine-track-check')
    other.postMessage('saved')
    other.close()
    await vi.waitFor(() => expect(check.state?.run?.queue).toEqual(['c', 'a']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(check.state!.run!.queue).toEqual(['c', 'a'])
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('mirrors a correction another window applied without requeueing the wine or saving', async () => {
    const corrected = makeWine({ id: 'a', name: 'A', vintage: 2018, photoIds: ['p1'] })
    const before = wineHash(store.wines[0])
    check.state = withRun('paused', ['b'], ['a'], { a: { hash: before, checkedAt: 1, answer: answer() } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    vi.mocked(db.putCheck).mockClear()
    vi.mocked(db.loadAll).mockResolvedValue({ wines: [corrected, $state.snapshot(store.wines[1])], tastings: [], cellars: [], movements: [], racks: [], placements: [] })
    vi.mocked(db.putCellars).mockResolvedValue()
    vi.mocked(db.getCheck).mockResolvedValue(withRun('paused', ['b'], ['a'], { a: { hash: wineHash(corrected), checkedAt: 3, answer: answer() } }))
    const other = new BroadcastChannel('wine-track-check')
    other.postMessage('saved')
    other.close()
    await vi.waitFor(() => expect(check.state!.checked.a.hash).toBe(wineHash(corrected)))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(check.state!.run).toMatchObject({ queue: ['b'], done: ['a'] })
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('makes no call while another window runs the check', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request: (_: string, task: () => Promise<void>) => held.then(task) } })
    check.state = withRun('paused', ['a'])
    resumeCheck()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(checkWine).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done' }))
  })
})

describe('the results', () => {
  const vintage: ReviewRow = { kind: 'fix', field: 'vintage', value: 2018, source: 'claude', accepted: true }

  it('keep the rest of an answer current after accepting one of its changes, without checking the wine again', async () => {
    const issues: CheckAnswer['issues'] = [
      { field: 'vintage', problem: 'Wrong year', proposed: '2018', severity: 'high' },
      { field: 'producer', problem: 'Looks misspelled', proposed: null, severity: 'medium' },
    ]
    check.state = withRun('paused', ['b'], ['a'], { a: { hash: wineHash(store.wines[0]), checkedAt: 3, answer: answer(issues) } })
    expect(await applyRows('a', [vintage])).toBe(true)
    expect(store.wines[0].vintage).toBe(2018)
    await vi.waitFor(() => expect(check.state!.checked.a.hash).toBe(wineHash(store.wines[0])))
    expect(check.state!.run!.queue).toEqual(['b'])
    const review = wineReviews().get('a')!
    expect(review.stale).toBe(false)
    expect(review.notes.map((n) => n.key)).toEqual(['claude:producer:Looks misspelled'])
  })

  it('leave nothing to review once a grape correction and an edited region are applied', async () => {
    const issues: CheckAnswer['issues'] = [
      { field: 'grapes', problem: 'Grapes missing', proposed: 'Syrah', severity: 'medium' },
      { field: 'region', problem: 'Region missing', proposed: 'Rhône', severity: 'medium' },
    ]
    const grapes = { grapes: [{ name: 'Syrah', percent: 100 }], confidence: 'printed-source' as const, sourceUrl: null }
    check.state = withRun('paused', ['b'], ['a'], { a: { hash: wineHash(store.wines[0]), checkedAt: 3, answer: { ...answer(issues), grapes, region: 'Rhône' } } })
    const rows = wineReviews()
      .get('a')!
      .rows.map((r): ReviewRow =>
        r.kind === 'field' && r.suggestion.field === 'region'
          ? { ...r, suggestion: { ...r.suggestion, value: 'Northern Rhône', edited: true }, accepted: true }
          : { ...r, accepted: true },
      )
    expect(rows.map((r) => r.kind === 'field' && r.suggestion.field)).toEqual(['grapes', 'region'])
    expect(await applyRows('a', rows)).toBe(true)
    expect(store.wines[0]).toMatchObject({ grapes: ['Syrah'], region: 'Northern Rhône' })
    await vi.waitFor(() => expect(check.state!.checked.a.hash).toBe(wineHash(store.wines[0])))
    expect(wineReviews().get('a')).toBeUndefined()
  })

  it('go stale when the text of a photo Claude read changes', async () => {
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', text: 'old' } as Awaited<ReturnType<typeof db.getPhoto>>)
    vi.mocked(db.putPhotos).mockResolvedValue()
    check.state = withRun('paused', ['b'], ['a'], { a: { hash: wineHash(store.wines[0]), checkedAt: 3, answer: answer() } })
    expect(await savePhotoTexts({ p1: 'new' })).toBe(true)
    await vi.waitFor(() => expect(check.state!.run!.queue).toEqual(['b', 'a']))
    expect(wineReviews().get('a')?.stale).toBe(true)
  })
})
