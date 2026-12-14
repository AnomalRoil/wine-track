import type { FailureKind, Result } from './ai'
import type { CheckAnswer } from './checkAi'
import type { Model } from './settings.svelte'
import type { Wine } from './types'

/** Which wines the Claude pass checks: those with local findings, those never checked, or all. */
export const SCOPES = ['flagged', 'unchecked', 'all'] as const
export type Scope = (typeof SCOPES)[number]

/** Claude's answer for a wine, and the state of the wine it answered for. */
export interface WineCheck {
  hash: string
  checkedAt: number
  answer: CheckAnswer
}

/** Findings the user dismissed, by key, for one state of a wine. */
export interface Dismissal {
  hash: string
  keys: string[]
}

/**
 * The Claude pass over the collection. 'running' goes on whenever the app is in view; 'paused' waits
 * for the user; 'stopped' waits for the user after an error every wine would hit, such as a bad key.
 */
export interface Run {
  status: 'running' | 'paused' | 'stopped' | 'done' | 'cancelled'
  scope: Scope
  model: Model
  /** Wine ids still to check, in order. */
  queue: string[]
  done: string[]
  failed: { wineId: string; reason: string }[]
  stopReason: FailureKind | null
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
  /** When each wine was last checked by Claude, kept across checks. */
  lastChecked: Record<string, number>
}

/** A new check with no result, keeping when wines were last checked. */
export function newCheck(previous: CheckState | null, now: number): CheckState {
  return { startedAt: now, updatedAt: now, checked: {}, dismissed: {}, run: null, lastChecked: previous?.lastChecked ?? {} }
}

/** The wines `scope` covers, in collection order. */
export function scopeWines(wines: readonly Wine[], scope: Scope, flagged: ReadonlySet<string>, lastChecked: Record<string, number>): string[] {
  return wines.filter((w) => scope === 'all' || (scope === 'flagged' ? flagged.has(w.id) : !(w.id in lastChecked))).map((w) => w.id)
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
export function stopRun(state: CheckState, reason: FailureKind, now: number): CheckState {
  return withRun(state, { status: 'stopped', stopReason: reason }, now)
}

function settle(run: Run, wineId: string): Pick<Run, 'queue' | 'status'> {
  const queue = run.queue.filter((id) => id !== wineId)
  return { queue, status: queue.length === 0 && run.status === 'running' ? 'done' : run.status }
}

export function recordAnswer(state: CheckState, wineId: string, hash: string, answer: CheckAnswer, now: number): CheckState {
  if (!state.run) return state
  const next = withRun(state, { ...settle(state.run, wineId), done: [...state.run.done.filter((id) => id !== wineId), wineId] }, now)
  return { ...next, checked: { ...state.checked, [wineId]: { hash, checkedAt: now, answer } }, lastChecked: { ...state.lastChecked, [wineId]: now } }
}

export function recordFailure(state: CheckState, wineId: string, reason: string, now: number): CheckState {
  if (!state.run) return state
  return withRun(state, { ...settle(state.run, wineId), failed: [...state.run.failed.filter((f) => f.wineId !== wineId), { wineId, reason }] }, now)
}

/** Drops a wine deleted since the run started. */
export function dropWine(state: CheckState, wineId: string, now: number): CheckState {
  return state.run ? withRun(state, settle(state.run, wineId), now) : state
}

/**
 * Queues again the wines edited since Claude checked them, while the run is ongoing; their answers
 * stay, marked stale by their hash, until the new one comes. `hashes` holds every wine of the collection.
 */
export function requeueStale(state: CheckState, hashes: ReadonlyMap<string, string>, now: number): CheckState {
  const run = state.run
  if (!run || !ongoing(run)) return state
  const stale = Object.entries(state.checked)
    .filter(([id, c]) => hashes.has(id) && hashes.get(id) !== c.hash && !run.queue.includes(id))
    .map(([id]) => id)
  const gone = run.queue.filter((id) => !hashes.has(id))
  if (stale.length === 0 && gone.length === 0) return state
  return withRun(
    state,
    { queue: [...run.queue.filter((id) => hashes.has(id)), ...stale], done: run.done.filter((id) => !stale.includes(id)) },
    now,
  )
}

/** How far the run is: wines answered or failed, out of all it covers. */
export function progress(run: Run): { done: number; total: number } {
  const done = run.done.length + run.failed.length
  return { done, total: done + run.queue.length }
}

/** FNV-1a of what a check reads of a wine, so an edit to any of it makes its answer stale. */
export function wineHash(w: Wine): string {
  const read = [
    w.name, w.producer, w.vintage, w.grapes, Object.entries(w.grapeShares).sort(), w.region, w.appellation, w.site,
    w.designation, w.country, w.color, w.sizeCl, w.lwin, w.drinkFrom, w.peakFrom, w.peakUntil, w.drinkUntil, w.photoIds,
  ]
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

/** A failure every wine would hit, which stops the run. */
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
  /** False while the app is hidden: the run waits without pausing. */
  active: () => boolean
  sleep: (ms: number) => Promise<void>
  now: () => number
}

/**
 * Checks the queued wines one at a time, committing after each, until the queue is empty or the run
 * stops, pauses, is cancelled, or the app hides. An answer that arrives after a cancel or a new check is
 * dropped; one that arrives after a pause is kept. Retries rate limits with a growing pause.
 */
export async function drive(d: Driver): Promise<void> {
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
    let result = await d.check(wineId)
    for (let attempt = 0; retryable(result) && attempt < MAX_RETRIES; attempt++) {
      await d.sleep(backoffMs(attempt))
      if (d.state()?.run?.status !== 'running' || d.state()?.run?.startedAt !== run.startedAt) return
      result = await d.check(wineId)
    }
    const now = d.state()
    if (!now?.run || now.run.startedAt !== run.startedAt || now.run.status === 'cancelled') return
    if (result.ok) await d.commit(recordAnswer(now, wineId, hash, result.data, d.now()))
    else if (fatal(result.kind)) return d.commit(stopRun(now, result.kind, d.now()))
    else await d.commit(recordFailure(now, wineId, result.kind, d.now()))
  }
}
