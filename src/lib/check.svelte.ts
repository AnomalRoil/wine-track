import { untrack } from 'svelte'
import { audit, auditWine, type AuditContext, type Finding } from './audit'
import { checkWine } from './checkAi'
import {
  afterReview,
  cancelRun,
  drive,
  markStale,
  newCheck,
  ongoing,
  pauseRun,
  progress,
  requeueStale,
  resumeRun,
  scopeWines,
  startRun,
  stopRun,
  textsHash,
  wineHash,
  type CheckState,
  type Scope,
} from './checkRun'
import { applyReview, dismiss, reviewedKeys, reviewWine, type WineReview } from './checkReview'
import * as db from './db'
import type { ReviewRow } from './details'
import { t } from './i18n.svelte'
import { findLwin } from './lwinData.svelte'
import { photoTexts } from './photoDraft.svelte'
import { serial } from './serial'
import { settings } from './settings.svelte'
import { changedPhotoTexts, patchWine, reloadStore, store } from './store.svelte'

export const check = $state({
  /** The check and its results; null before the first check or after clearing. */
  state: null as CheckState | null,
  /** A Claude pass finished while the app was open, and the user has not seen it yet. */
  finished: false,
  /** Another window of the app runs the check, so this one only shows it. */
  elsewhere: false,
})

/** This window holds the check lock, or there is none: only then does it run and save the check. */
let holding = $state(true)

/** Region of each LWIN code the collection uses, read once per check. */
let lwinRegions = $state.raw<ReadonlyMap<string, string>>(new Map())

function context(): AuditContext {
  return { wines: store.wines, year: new Date().getFullYear(), lwinRegions }
}

const findings = $derived(check.state ? audit(context()) : new Map<string, Finding[]>())

const reviews = $derived.by(() => {
  const state = check.state
  const out = new Map<string, WineReview>()
  if (!state) return out
  for (const wine of store.wines) {
    const found = findings.get(wine.id) ?? []
    const checked = state.checked[wine.id]
    if (found.length === 0 && !checked) continue
    const review = reviewWine(wine, found, checked, state.dismissed[wine.id])
    if (review.severity !== null || review.stale) out.set(wine.id, review)
  }
  return out
})

/** The local findings of each wine with any, while a check is shown. */
export function localFindings(): Map<string, Finding[]> {
  return findings
}

/** What is left to review for each wine with anything, or whose answer is stale. */
export function wineReviews(): Map<string, WineReview> {
  return reviews
}

/** "12 of 80 checked" while a Claude pass is ongoing, "3 to review" while results wait; null otherwise. */
export function badgeText(): string | null {
  const run = check.state?.run ?? null
  if (run && ongoing(run)) return t('check.progress', progress(run))
  const n = [...reviews.values()].filter((r) => r.severity !== null).length
  return n > 0 ? t('check.badge', { n }) : null
}

const writes = serial()

/** Saving the check failed, so the run must not go on making calls it cannot record. */
class SaveError extends Error {}

/** Sets the state at once, so the next step reads it, and saves it in turn; rejects with a SaveError. */
function commit(next: CheckState | null): Promise<void> {
  if (!holding) return Promise.resolve()
  const finished = next?.run?.status === 'done' && check.state?.run?.status === 'running'
  check.state = next
  const saved = next ? $state.snapshot(next) : null
  return writes(() => (saved ? db.putCheck(saved) : db.deleteCheck())).then(
    () => {
      if (finished) finish()
    },
    (e) => {
      throw new SaveError('Saving the check failed', { cause: e })
    },
  )
}

/** Like commit, for the user's actions, which have nothing to stop when the save fails. */
function save(next: CheckState | null): Promise<void> {
  return commit(next).catch((e) => console.error(e))
}

function finish() {
  check.finished = true
  notify(t('check.finished')).catch((e) => console.error('The check notification failed', e))
}

/** Shows a local notification when the user allowed them, from the service worker where there is one, as Android requires. */
async function notify(text: string): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const registration = await navigator.serviceWorker?.getRegistration()
  if (registration) await registration.showNotification(text, { tag: 'check' })
  else new Notification(text)
}

async function loadRegions(): Promise<void> {
  const codes = [...new Set(store.wines.flatMap((w) => (w.lwin ? [w.lwin] : [])))]
  const found = await findLwin(codes)
  lwinRegions = new Map(found.flatMap((w) => (w?.region ? [[w.lwin, w.region] as const] : [])))
}

/** The call in flight, to stop when its answer is no longer wanted. */
let call: AbortController | null = null
let driving = false
/** The Claude pass this window runs, settled once it stops. */
let driven: Promise<void> = Promise.resolve()
let hides = 0

const LOCK = 'wine-track-check'

/** Frees the check lock this window holds; null while it holds none. */
let release: (() => void) | null = null
/** Stops waiting for the check lock. */
let waiting: AbortController | null = null
/** The check and wines in memory are as saved: no other window could have changed them since they were read. */
let fresh = false

/**
 * Takes the check lock while the app is in view, waiting for it when another window holds it, then runs
 * the check. Only the window holding it runs and saves the check, and it lets go once hidden, so the
 * window in use gets it. Retries on the next show or focus when reading fails.
 */
function claim(): void {
  const locks = navigator.locks
  if (!locks || release || waiting || document.visibilityState !== 'visible') return
  const wait = new AbortController()
  waiting = wait
  const hold = async (): Promise<void> => {
    waiting = null
    if (!fresh) await read()
    fresh = false
    if (document.visibilityState !== 'visible') return
    const held = new Promise<void>((resolve) => (release = resolve))
    holding = true
    check.elsewhere = false
    staleTexts().catch((e) => console.error('Reading the photo texts failed', e))
    wake()
    return held
  }
  locks
    .request(LOCK, { ifAvailable: true }, (lock) => (lock ? hold() : null))
    .then((taken) => {
      if (taken !== null) return
      check.elsewhere = true
      fresh = false
      return locks.request(LOCK, { signal: wait.signal }, hold)
    })
    .catch((e) => {
      if (waiting === wait) waiting = null
      if (!(e instanceof DOMException && e.name === 'AbortError')) console.error('Taking the check lock failed', e)
    })
}

/** Frees the check lock once the pass stopped and its saves landed, so the next window reads them. */
async function yieldLock(): Promise<void> {
  while (driving) await driven
  await writes(async () => {})
  if (!release || document.visibilityState === 'visible') return
  holding = false
  release()
  release = null
}

/** Reads the wines and the check again, which the window running the check may have changed. */
async function read(): Promise<void> {
  await reloadStore()
  check.state = (await db.getCheck()) ?? null
  if (check.state) await loadRegions()
}

function refresh(): void {
  claim()
  if (!check.elsewhere || document.visibilityState !== 'visible') return
  read().catch((e) => console.error('Reading the check failed', e))
}

/** Tells the window running the check about wines and photo texts this one changed: an array of the photo IDs. */
let channel: BroadcastChannel | null = null

/** Marks stale the answers whose photo texts changed since Claude read them, as while no window held the check. */
async function staleTexts(): Promise<void> {
  const recorded = store.wines.filter((w) => check.state?.checked[w.id]?.texts !== undefined)
  const now = await Promise.all(recorded.map(async (w) => textsHash(await photoTexts(w.photoIds))))
  if (!check.state || !holding) return
  const changed = recorded.filter((w, i) => check.state!.checked[w.id]?.texts !== now[i]).map((w) => w.id)
  const current = $state.snapshot(check.state)
  const next = markStale(current, changed, Date.now())
  if (next !== current) save(next)
}

/** Claude read the label text, so an answer goes stale when the text of one of the wine's photos changes. */
function photosChanged(photos: readonly string[]): void {
  if (!check.state || photos.length === 0) return
  const changed = new Set(photos)
  const wines = store.wines.filter((w) => w.photoIds.some((id) => changed.has(id))).map((w) => w.id)
  const current = $state.snapshot(check.state)
  const next = markStale(current, wines, Date.now())
  if (next !== current) save(next)
}

/** Runs the Claude pass while it is running and the app is in view. */
function kick(): void {
  if (driving || !holding || !store.loaded || check.state?.run?.status !== 'running' || document.visibilityState !== 'visible') return
  driving = true
  driven = drive({
    state: () => (check.state ? $state.snapshot(check.state) : null),
    commit,
    check: async (wineId) => {
      const found = store.wines.find((w) => w.id === wineId)
      if (!found) return { ok: false, kind: 'error', detail: 'deleted' }
      const wine = $state.snapshot(found)
      call = new AbortController()
      const signal = call.signal
      const texts = await photoTexts(wine.photoIds)
      return checkWine(settings, check.state!.run!.model, wine, {
        locale: settings.locale,
        texts,
        findings: auditWine(wine, context()),
        signal,
      })
    },
    hash: (wineId) => {
      const wine = store.wines.find((w) => w.id === wineId)
      return wine ? wineHash(wine) : null
    },
    texts: async (wineId) => textsHash(await photoTexts(store.wines.find((w) => w.id === wineId)?.photoIds ?? [])),
    active: () => document.visibilityState === 'visible',
    hides: () => hides,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  })
    .catch((e) => {
      console.error('The collection check failed', e)
      // Stops rather than retrying the same failure at once.
      if (check.state) save(stopRun($state.snapshot(check.state), e instanceof SaveError ? 'storage' : 'error', Date.now()))
    })
    .finally(() => {
      driving = false
      // Resumed, or started again, while the last answer was coming.
      kick()
    })
}

/** Goes on with the pass when the app comes into view or back online, resuming one the connection stopped. */
function wake(): void {
  if (!holding) return
  const run = check.state?.run
  if (run?.status === 'stopped' && run.stopReason === 'offline' && navigator.onLine && document.visibilityState === 'visible') {
    save(resumeRun($state.snapshot(check.state!), Date.now()))
  }
  kick()
}

function onVisibility() {
  if (document.visibilityState === 'hidden') {
    hides++
    waiting?.abort()
    yieldLock().catch((e) => console.error('Freeing the check lock failed', e))
  }
  wake()
  refresh()
}

/** Wines being saved from a review, whose answer moves to their new state once saved rather than going stale. */
const applying = new Set<string>()

/** Reads the saved check and goes on with its Claude pass whenever the app is in view. */
export async function initCheck(): Promise<void> {
  holding = navigator.locks === undefined
  check.state = (await db.getCheck()) ?? null
  if (check.state) await loadRegions()
  fresh = true
  claim()
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(LOCK)
    channel.onmessage = ({ data }: MessageEvent<string[]>) => {
      if (!holding) return
      reloadStore()
        .then(() => photosChanged(data))
        .catch((e) => console.error('Reading the wines failed', e))
    }
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', refresh)
  window.addEventListener('online', wake)
  $effect.root(() => {
    // A wine this run checked goes back in the queue when edited while the pass is ongoing.
    $effect(() => {
      if (!holding) return
      const state = check.state
      if (!ongoing(state?.run ?? null)) return
      const hashes = new Map(store.wines.map((w) => [w.id, applying.has(w.id) ? (state!.checked[w.id]?.hash ?? '') : wineHash(w)]))
      const current = $state.snapshot(state!)
      const next = requeueStale(current, hashes, Date.now())
      if (next !== current) save(next)
    })
    $effect(() => {
      const photos = changedPhotoTexts()
      untrack(() => (holding ? photosChanged(photos) : channel?.postMessage([...photos])))
    })
    // Wines this window saved, which the window running the check reads again.
    $effect(() => {
      if (holding) return
      JSON.stringify(store.wines)
      untrack(() => channel?.postMessage([]))
    })
  })
  wake()
}

/** Runs the local checks, starting a new check that drops the earlier answers and dismissals. */
export async function startCheck(): Promise<void> {
  call?.abort()
  await save(newCheck(Date.now()))
  await loadRegions()
}

/** The wines a Claude pass over `scope` checks. */
export function scopeIds(scope: Scope): string[] {
  return scopeWines(store.wines, scope, new Set(findings.keys()), check.state?.checked ?? {})
}

export function startClaude(scope: Scope): void {
  if (!check.state) return
  save(startRun($state.snapshot(check.state), scopeIds(scope), scope, settings.model, Date.now()))
  kick()
}

export function pauseCheck(): void {
  if (check.state) save(pauseRun($state.snapshot(check.state), Date.now()))
}

export function resumeCheck(): void {
  if (!check.state) return
  save(resumeRun($state.snapshot(check.state), Date.now()))
  kick()
}

export function cancelCheck(): void {
  if (!check.state) return
  call?.abort()
  save(cancelRun($state.snapshot(check.state), Date.now()))
}

export function clearCheck(): void {
  call?.abort()
  check.finished = false
  save(null)
}

/** Hides `keys` of a wine's findings until the wine changes. */
export function dismissFindings(wineId: string, keys: string[]): void {
  const wine = store.wines.find((w) => w.id === wineId)
  if (!check.state || !wine) return
  const state = $state.snapshot(check.state)
  save({ ...state, dismissed: { ...state.dismissed, [wineId]: dismiss(state.dismissed[wineId], wine, keys) } })
}

/**
 * Saves the accepted rows to the wine through the normal save path, keeping the rest of Claude's answer
 * current for the wine as saved, then dismisses what was reviewed. False when the save failed or the
 * wine changed meanwhile.
 */
export async function applyRows(wineId: string, rows: ReviewRow[]): Promise<boolean> {
  const wine = store.wines.find((w) => w.id === wineId)
  if (!wine) return false
  const before = wineHash(wine)
  const reviewed = reviewedKeys(reviews.get(wineId), rows)
  const patch = applyReview($state.snapshot(wine), rows)
  if (Object.keys(patch).length > 0) {
    applying.add(wineId)
    try {
      if ((await patchWine(wineId, () => patch)) !== 'saved') return false
    } finally {
      applying.delete(wineId)
    }
  }
  const saved = store.wines.find((w) => w.id === wineId)
  if (!check.state || !saved) return true
  await save(afterReview($state.snapshot(check.state), wineId, before, wineHash(saved), reviewed, Date.now()))
  return true
}
