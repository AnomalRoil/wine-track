import type { FailureKind, Result } from './ai'
import type { CheckAnswer } from './checkAi'
import type { PhotoTexts } from './photoText'
import type { Model } from './settings.svelte'
import type { Wine } from './types'

/** Which wines the Claude pass checks: those with local findings, those never checked, or all. */
export const SCOPES = ['flagged', 'unchecked', 'all'] as const
export type Scope = (typeof SCOPES)[number]

/** Claude's answer for a wine, and the state of the wine it answered for. */
export interface WineCheck {
  hash: string
  /** The textsHash of the photo texts Claude read; absent from checks saved before it was recorded. */
  texts?: string
  checkedAt: number
  answer: CheckAnswer
}

/** Findings the user dismissed, by key, for one state of a wine. */
export interface Dismissal {
  hash: string
  keys: string[]
}

/** Why a run stopped: an error every wine would hit, or progress that could not be saved. */
export type StopReason = FailureKind | 'storage'

/**
 * The Claude pass over the collection. 'running' goes on whenever the app is in view; 'paused' waits
 * for the user; 'stopped' waits for the user after an error every wine would hit, such as a bad key,
 * or for the connection to come back.
 */
export interface Run {
  status: 'running' | 'paused' | 'stopped' | 'done' | 'cancelled'
  scope: Scope
  model: Model
  /** Wine ids still to check, in order. */
  queue: string[]
  done: string[]
  failed: { wineId: string; reason: FailureKind }[]
  stopReason: StopReason | null
  startedAt: number
  updatedAt: number
}

/** A collection check and its results, saved after each step so it survives the app closing. */
export interface CheckState {
  startedAt: number
  updatedAt: number
  checked: Record<string, WineCheck>
  dismissed: Record<string, Dismissal>
  run: Run | null
}

/** A new check with no result. */
export function newCheck(now: number): CheckState {
  return { startedAt: now, updatedAt: now, checked: {}, dismissed: {}, run: null }
}

/** The wines `scope` covers, in collection order; 'unchecked' covers those with no answer for their current state. */
export function scopeWines(wines: readonly Wine[], scope: Scope, flagged: ReadonlySet<string>, checked: Record<string, WineCheck>): string[] {
  const covers = (w: Wine) => scope === 'all' || (scope === 'flagged' ? flagged.has(w.id) : checked[w.id]?.hash !== wineHash(w))
  return wines.filter(covers).map((w) => w.id)
}

export function startRun(state: CheckState, ids: string[], scope: Scope, model: Model, now: number): CheckState {
  const run: Run = { status: ids.length > 0 ? 'running' : 'done', scope, model, queue: ids, done: [], failed: [], stopReason: null, startedAt: now, updatedAt: now }
  return { ...state, updatedAt: now, run }
}

function withRun(state: CheckState, patch: Partial<Run>, now: number): CheckState {
  if (!state.run) return state
  return { ...state, updatedAt: now, run: { ...state.run, ...patch, updatedAt: now } }
}

/** True while the run has wines left and is not cancelled. */
export function ongoing(run: Run | null): boolean {
  return run !== null && (run.status === 'running' || run.status === 'paused' || run.status === 'stopped')
}

export function pauseRun(state: CheckState, now: number): CheckState {
  return state.run?.status === 'running' ? withRun(state, { status: 'paused' }, now) : state
}

export function resumeRun(state: CheckState, now: number): CheckState {
  return state.run?.status === 'paused' || state.run?.status === 'stopped' ? withRun(state, { status: 'running', stopReason: null }, now) : state
}

export function cancelRun(state: CheckState, now: number): CheckState {
  return ongoing(state.run) ? withRun(state, { status: 'cancelled', queue: [] }, now) : state
}

/** Stops the run on an error every wine would hit; the wine it was checking stays first in the queue. */
export function stopRun(state: CheckState, reason: StopReason, now: number): CheckState {
  return withRun(state, { status: 'stopped', stopReason: reason }, now)
}

function settle(run: Run, wineId: string): Pick<Run, 'queue' | 'status'> {
  const queue = run.queue.filter((id) => id !== wineId)
  return { queue, status: queue.length === 0 && run.status === 'running' ? 'done' : run.status }
}

export function recordAnswer(state: CheckState, wineId: string, hash: string, texts: string, answer: CheckAnswer, now: number): CheckState {
  if (!state.run) return state
  const next = withRun(state, { ...settle(state.run, wineId), done: [...state.run.done.filter((id) => id !== wineId), wineId] }, now)
  return { ...next, checked: { ...state.checked, [wineId]: { hash, texts, checkedAt: now, answer } } }
}

export function recordFailure(state: CheckState, wineId: string, reason: FailureKind, now: number): CheckState {
  if (!state.run) return state
  return withRun(state, { ...settle(state.run, wineId), failed: [...state.run.failed.filter((f) => f.wineId !== wineId), { wineId, reason }] }, now)
}

/** Drops a wine deleted since the run started. */
export function dropWine(state: CheckState, wineId: string, now: number): CheckState {
  return state.run ? withRun(state, settle(state.run, wineId), now) : state
}

/**
 * Queues again the wines this run checked and that were edited since, while the run is ongoing; their
 * answers stay, marked stale by their hash, until the new one comes. `hashes` holds every wine of the collection.
 */
export function requeueStale(state: CheckState, hashes: ReadonlyMap<string, string>, now: number): CheckState {
  const run = state.run
  if (!run || !ongoing(run)) return state
  const stale = run.done.filter((id) => hashes.has(id) && hashes.get(id) !== state.checked[id]?.hash && !run.queue.includes(id))
  const gone = run.queue.filter((id) => !hashes.has(id))
  if (stale.length === 0 && gone.length === 0) return state
  return withRun(
    state,
    { queue: [...run.queue.filter((id) => hashes.has(id)), ...stale], done: run.done.filter((id) => !stale.includes(id)) },
    now,
  )
}

/** Marks the answers for `wineIds` stale, as when what Claude read of them changed outside the record. */
export function markStale(state: CheckState, wineIds: readonly string[], now: number): CheckState {
  const ids = wineIds.filter((id) => state.checked[id] && state.checked[id].hash !== '')
  if (ids.length === 0) return state
  const checked = { ...state.checked }
  for (const id of ids) checked[id] = { ...checked[id], hash: '' }
  return { ...state, updatedAt: now, checked }
}

/**
 * Moves the answer and dismissals of a wine from its state `from` to `to`, after the user saved changes
 * the check proposed, so the rest of the answer stays current; then dismisses `keys` for the new state.
 */
export function afterReview(state: CheckState, wineId: string, from: string, to: string, keys: readonly string[], now: number): CheckState {
  const checked = state.checked[wineId]
  const dismissed = state.dismissed[wineId]
  const kept = dismissed && (dismissed.hash === from || dismissed.hash === to) ? dismissed.keys : []
  return {
    ...state,
    updatedAt: now,
    checked: checked?.hash === from ? { ...state.checked, [wineId]: { ...checked, hash: to } } : state.checked,
    dismissed: { ...state.dismissed, [wineId]: { hash: to, keys: [...new Set([...kept, ...keys])] } },
  }
}

/** How far the run is: wines answered or failed, out of all it covers. */
export function progress(run: Run): { done: number; total: number } {
  const done = run.done.length + run.failed.length
  return { done, total: done + run.queue.length }
}

/** FNV-1a of what a check reads of a wine, so an edit to any of it makes its answer stale. */
export function wineHash(w: Wine): string {
  return fnv([
    w.name, w.producer, w.vintage, w.grapes, Object.entries(w.grapeShares).sort(), w.region, w.appellation, w.site,
    w.designation, w.country, w.color, w.sizeCl, w.lwin, w.drinkFrom, w.peakFrom, w.peakUntil, w.drinkUntil, w.photoIds,
  ])
}

/** FNV-1a of the text read on a wine's photos, which wineHash leaves out as it lives with the photos. */
export function textsHash(texts: PhotoTexts): string {
  return fnv(texts)
}

function fnv(read: unknown): string {
  let h = 0x811c9dc5
  for (const c of JSON.stringify(read)) {
    h ^= c.codePointAt(0)!
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** A failure worth retrying after a pause: rate limits and an overloaded API. */
export function retryable(result: Result<unknown>): boolean {
  return !result.ok && (result.kind === 'rate-limit' || (result.kind === 'error' && /^(529|503)\b/.test(result.detail ?? '')))
}

/** A failure every wine would hit, which stops the run; 'offline' resumes once the connection is back. */
export function fatal(kind: FailureKind): boolean {
  return kind === 'auth' || kind === 'no-key' || kind === 'offline'
}

export const MAX_RETRIES = 4
/** The wait before retry `attempt`, doubling from 10 s. */
export function backoffMs(attempt: number): number {
  return 10_000 * 2 ** attempt
}

export interface Driver {
  /** The state as last committed. */
  state: () => CheckState | null
  commit: (state: CheckState) => Promise<void>
  /** Checks one wine with Claude. */
  check: (wineId: string) => Promise<Result<CheckAnswer>>
  /** The wine's current hash, or null when it is gone. */
  hash: (wineId: string) => string | null
  /** The textsHash of the wine's photos as stored now. */
  texts: (wineId: string) => Promise<string>
  /** False while the app is hidden: the run waits without pausing. */
  active: () => boolean
  /** How many times the app was hidden so far, to tell a call the background cut off. */
  hides: () => number
  sleep: (ms: number) => Promise<void>
  now: () => number
}

/**
 * Checks the queued wines one at a time, committing after each, until the queue is empty or the run
 * stops, pauses, is cancelled, or the app hides. An answer that arrives after a cancel or a new check is
 * dropped; one that arrives after a pause is kept. A wine whose call failed while the app was hidden, or
 * that was edited or had a photo text changed during its call, stays first in the queue. Retries rate limits with a growing pause.
 * Rejects when a commit fails, so no call is made whose result cannot be saved.
 */
export async function drive(d: Driver): Promise<void> {
  let retry = { wineId: '', startedAt: 0, attempt: 0 }
  for (;;) {
    const state = d.state()
    const run = state?.run
    if (!state || run?.status !== 'running' || !d.active()) return
    const wineId = run.queue[0]
    if (wineId === undefined) return d.commit(withRun(state, { status: 'done' }, d.now()))
    const hash = d.hash(wineId)
    if (hash === null) {
      await d.commit(dropWine(state, wineId, d.now()))
      continue
    }
    if (retry.wineId !== wineId || retry.startedAt !== run.startedAt) retry = { wineId, startedAt: run.startedAt, attempt: 0 }
    const hides = d.hides()
    const texts = await d.texts(wineId)
    const result = await d.check(wineId)
    const textsAfter = await d.texts(wineId)
    const now = d.state()
    if (!now?.run || now.run.startedAt !== run.startedAt || now.run.status === 'cancelled') return
    if (d.hash(wineId) !== hash || textsAfter !== texts || (!result.ok && d.hides() !== hides)) continue
    if (retryable(result) && retry.attempt < MAX_RETRIES) {
      await d.sleep(backoffMs(retry.attempt++))
      continue
    }
    if (result.ok) await d.commit(recordAnswer(now, wineId, hash, texts, result.data, d.now()))
    else if (fatal(result.kind)) return d.commit(stopRun(now, result.kind, d.now()))
    else await d.commit(recordFailure(now, wineId, result.kind, d.now()))
  }
}
