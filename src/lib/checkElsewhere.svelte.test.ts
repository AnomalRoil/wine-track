import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Result } from './ai'
import { check, initCheck, pauseCheck, resumeCheck, wineReviews } from './check.svelte'
import { checkWine, type CheckAnswer } from './checkAi'
import { newCheck, startRun, textsHash, wineHash, type CheckState } from './checkRun'
import * as db from './db'
import { savePhotoTexts, store } from './store.svelte'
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

interface Waiter {
  task: (lock: Lock | null) => unknown
  signal?: AbortSignal
  settle: (result: Promise<unknown>) => void
}

/** One lock shared by this window and the other one, which `otherTakes` stands for. */
const lock = {
  held: false,
  queue: [] as Waiter[],
  grant(waiter: Waiter) {
    lock.held = true
    const result = Promise.resolve().then(() => waiter.task({} as Lock))
    result.finally(() => {
      lock.held = false
      const next = lock.queue.shift()
      if (next) lock.grant(next)
    }).catch(() => {})
    waiter.settle(result)
  },
  request(_: string, options: LockOptions | Waiter['task'], task?: Waiter['task']): Promise<unknown> {
    const opts = typeof options === 'function' ? {} : options
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { task: task ?? (options as Waiter['task']), signal: opts.signal, settle: (r) => r.then(resolve, reject) }
      if (!lock.held) return lock.grant(waiter)
      if (opts.ifAvailable) return waiter.settle(Promise.resolve(waiter.task(null)))
      lock.queue.push(waiter)
      opts.signal?.addEventListener('abort', () => {
        lock.queue = lock.queue.filter((w) => w !== waiter)
        reject(new DOMException('Aborted', 'AbortError'))
      })
    })
  },
}

/** Holds the lock as the other window does, returning what frees it. */
function otherTakes(): () => void {
  let free = () => {}
  lock.request('', () => new Promise<void>((resolve) => (free = resolve)))
  return () => free()
}

const answer = { grapes: { grapes: [], confidence: 'unknown', sourceUrl: null }, issues: [] } as unknown as CheckAnswer
const wines = () => [makeWine({ id: 'a', name: 'A', vintage: 2015, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })]

/** A check that answered for `a` as it is in `wines`, with `b` left in the queue. */
function running(wines: Wine[], status: 'running' | 'paused' = 'running'): CheckState {
  const state = startRun(newCheck(1), ['a', 'b'], 'all', 'claude-sonnet-5-5', 2)
  return { ...state, checked: { a: { hash: wineHash(wines[0]), checkedAt: 3, answer } }, run: { ...state.run!, status, queue: ['b'], done: ['a'] } }
}

function loads(wines: Wine[]) {
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [], movements: [], racks: [], placements: [] })
}

/** Messages this window sends the one running the check. */
const sent: string[][] = []
/** The other window's end of the channel. */
const other = new BroadcastChannel('wine-track-check')
other.onmessage = ({ data }) => sent.push(data)
let freeOther = () => {}

beforeAll(async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: lock })
  freeOther = otherTakes()
  store.loaded = true
  store.wines = wines()
  vi.mocked(db.getCheck).mockResolvedValue(running(store.wines))
  await initCheck()
})

afterAll(() => other.close())

beforeEach(() => {
  vi.mocked(db.putCheck).mockReset()
  vi.mocked(db.putCheck).mockResolvedValue()
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.putCellars).mockResolvedValue()
  vi.mocked(checkWine).mockReset()
  vi.mocked(checkWine).mockResolvedValue({ ok: true, data: answer })
  visibility = 'visible'
  sent.length = 0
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

  it('tells the other window about the wines and photo texts it changed, without saving the check', async () => {
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', text: 'old' } as Awaited<ReturnType<typeof db.getPhoto>>)
    vi.mocked(db.putPhotos).mockResolvedValue()
    store.wines = [makeWine({ id: 'a', name: 'A', vintage: 2018, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })]
    await vi.waitFor(() => expect(sent).toContainEqual([]))
    expect(await savePhotoTexts({ p1: 'new' })).toBe(true)
    await vi.waitFor(() => expect(sent).toContainEqual(['p1']))
    expect(check.state!.run).toMatchObject({ queue: ['b'], done: ['a'] })
    expect(db.putCheck).not.toHaveBeenCalled()
  })

  it('stops waiting for the check while hidden, and reads it again when it comes into view', async () => {
    const later = [...wines(), makeWine({ id: 'c', name: 'C' })]
    loads(later)
    vi.mocked(db.getCheck).mockResolvedValue({ ...running(later), run: { ...running(later).run!, queue: [], done: ['a', 'b'], status: 'done' } })
    setVisibility('hidden')
    await vi.waitFor(() => expect(lock.queue).toHaveLength(0))
    setVisibility('visible')
    await vi.waitFor(() => expect(check.state!.run!.status).toBe('done'))
    expect(lock.queue).toHaveLength(1)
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

  it('takes the check over once the other window lets go, trying again when reading it failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(db.loadAll).mockRejectedValueOnce(new Error('read'))
    vi.mocked(db.getCheck).mockResolvedValue(running(wines()))
    freeOther()
    await vi.waitFor(() => expect(lock.held).toBe(false))
    expect(check.elsewhere).toBe(true)
    loads(wines())
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ status: 'done', done: ['a', 'b'] }))
    expect(check.elsewhere).toBe(false)
    expect(lock.held).toBe(true)
    expect(checkWine).toHaveBeenCalledTimes(1)
    expect(db.putCheck).toHaveBeenCalled()
  })
})

describe('the window running the check', () => {
  it('requeues a checked wine another window edited', async () => {
    check.state = running(store.wines, 'paused')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(check.state.run).toMatchObject({ queue: ['b'], done: ['a'] })
    loads([makeWine({ id: 'a', name: 'A', vintage: 2018, photoIds: ['p1'] }), makeWine({ id: 'b', name: 'B' })])
    other.postMessage([])
    await vi.waitFor(() => expect(check.state!.run).toMatchObject({ queue: ['b', 'a'], done: [] }))
    expect(store.wines[0].vintage).toBe(2018)
  })

  it('makes an answer stale when another window changed the text of a photo Claude read', async () => {
    const done = running(store.wines)
    check.state = { ...done, run: { ...done.run!, status: 'done', queue: [], done: ['a', 'b'] } }
    expect(wineReviews().get('a')?.stale).toBeFalsy()
    other.postMessage(['p1'])
    await vi.waitFor(() => expect(check.state!.checked.a.hash).toBe(''))
    expect(wineReviews().get('a')?.stale).toBe(true)
  })

  it('lets go of the check once hidden, after saving the answer it was waiting for', async () => {
    let answered = (_: Result<CheckAnswer>) => {}
    vi.mocked(checkWine).mockImplementationOnce(() => new Promise((resolve) => (answered = resolve)))
    check.state = running(store.wines, 'paused')
    resumeCheck()
    await vi.waitFor(() => expect(checkWine).toHaveBeenCalledTimes(1))
    setVisibility('hidden')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lock.held).toBe(true)
    expect(check.elsewhere).toBe(false)
    answered({ ok: true, data: answer })
    await vi.waitFor(() => expect(lock.held).toBe(false))
    expect(check.elsewhere).toBe(false)
    expect(db.putCheck).toHaveBeenLastCalledWith(expect.objectContaining({ run: expect.objectContaining({ queue: [], done: ['a', 'b'] }) }))
  })

  it('makes an answer stale once back in view when a photo text changed while no window held the check', async () => {
    const done = running(wines())
    const read = { ...done, checked: { a: { ...done.checked.a, texts: textsHash(['old']) } }, run: { ...done.run!, status: 'done' as const, queue: [], done: ['a', 'b'] } }
    vi.mocked(db.getCheck).mockResolvedValue(read)
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', text: 'old' } as Awaited<ReturnType<typeof db.getPhoto>>)
    loads(wines())
    expect(await savePhotoTexts({ p1: 'new' })).toBe(true)
    vi.mocked(db.getPhoto).mockResolvedValue({ id: 'p1', text: 'new' } as Awaited<ReturnType<typeof db.getPhoto>>)
    setVisibility('visible')
    expect(check.elsewhere).toBe(false)
    await vi.waitFor(() => expect(check.state!.checked.a.hash).toBe(''))
    expect(check.elsewhere).toBe(false)
    expect(lock.held).toBe(true)
    setVisibility('hidden')
    await vi.waitFor(() => expect(lock.held).toBe(false))
  })

  it('shows the check read-only while another window in view runs it, and takes it back once that one hides', async () => {
    const free = otherTakes()
    setVisibility('visible')
    await vi.waitFor(() => expect(lock.queue).toHaveLength(1))
    expect(check.elsewhere).toBe(true)
    free()
    await vi.waitFor(() => expect(check.elsewhere).toBe(false))
  })
})
