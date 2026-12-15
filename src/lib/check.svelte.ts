import { untrack } from 'svelte'
import { audit, auditWine, type AuditContext, type Finding } from './audit'
import { checkWine } from './checkAi'
import {
  afterReview,
  cancelRun,
  drive,
  newCheck,
  ongoing,
  pauseRun,
  progress,
  requeueStale,
  resumeRun,
  scopeWines,
  startRun,
  stopRun,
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
import { patchWine, photoTextRevision, reloadStore, store } from './store.svelte'
import type { Wine } from './types'

export const check = $state({
  /** The check and its results; null before the first check or after clearing. */
  state: null as CheckState | null,
  /** A Claude pass finished while the app was open, and the user has not seen it yet. */
  finished: false,
  /** Another window of the app has the check, so this one leaves it alone until that window closes. */
  elsewhere: false,
})

/** Region of each LWIN code the collection uses, read once per check. */
let lwinRegions = $state.raw<ReadonlyMap<string, string>>(new Map())

/** The text of each photo of the collection, by photo id, as last read; part of each wine's hash. */
let texts = $state.raw<ReadonlyMap<string, string | undefined>>(new Map())

/** Reads the text of photos `ids` again, all of the collection's by default. */
async function loadTexts(ids = store.wines.flatMap((w) => w.photoIds)): Promise<void> {
  const photos = await Promise.all(ids.map((id) => db.getPhoto(id)))
  texts = new Map([...texts, ...ids.map((id, i) => [id, photos[i]?.text] as const)])
}

function hashOf(wine: Wine): string {
  return wineHash(wine, wine.photoIds.map((id) => texts.get(id)))
}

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
    const review = reviewWine(wine, hashOf(wine), found, checked, state.dismissed[wine.id])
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

/** This window is reading the saved check, which it must not overwrite before it knows it. */
let reading = false

/** Saving the check failed, so the run must not go on making calls it cannot record. */
class SaveError extends Error {}

/** Sets the state at once, so the next step reads it, and saves it in turn; rejects with a SaveError. */
function commit(next: CheckState | null): Promise<void> {
  if (check.elsewhere || reading) return Promise.resolve()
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
let hides = 0

/** Runs the Claude pass while it is running and the app is in view. */
function kick(): void {
  if (driving || check.elsewhere || reading || !store.loaded || check.state?.run?.status !== 'running' || document.visibilityState !== 'visible') return
  driving = true
  drive({
    state: () => (check.state ? $state.snapshot(check.state) : null),
    commit,
    check: async (wineId) => {
      const found = store.wines.find((w) => w.id === wineId)
      if (!found) return { ok: false, kind: 'error', detail: 'deleted' }
      const wine = $state.snapshot(found)
      call = new AbortController()
      const signal = call.signal
      return checkWine(settings, check.state!.run!.model, wine, {
        locale: settings.locale,
        texts: await photoTexts(wine.photoIds),
        findings: auditWine(wine, context()),
        signal,
      })
    },
    hash: async (wineId) => {
      const ids = store.wines.find((w) => w.id === wineId)?.photoIds
      if (!ids) return null
      // Also refreshes the texts the effects compare the recorded hash with.
      await loadTexts(ids)
      const wine = store.wines.find((w) => w.id === wineId)
      return wine ? hashOf(wine) : null
    },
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
  const run = check.state?.run
  if (run?.status === 'stopped' && run.stopReason === 'offline' && navigator.onLine && document.visibilityState === 'visible') {
    save(resumeRun($state.snapshot(check.state!), Date.now()))
  }
  kick()
}

/** Reads the photo texts and wines again, which another window may have changed, so the check's effects catch the edits. */
function reload(): Promise<void> {
  // Texts first, so an edited text requeues its wine before a deleted wine can end the run.
  return (check.state ? loadTexts() : Promise.resolve())
    .then(reloadStore)
    .catch((e) => console.error('Reading the wines failed', e))
}

function onVisibility() {
  if (document.visibilityState === 'hidden') hides++
  else reload().then(wake)
}

/** Wines being saved from a review, whose answer moves to their new state once saved rather than going stale. */
const applying = new Set<string>()

/** Resolves the next time the app comes into view or gets the focus. */
function shown(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      if (document.visibilityState !== 'visible') return
      document.removeEventListener('visibilitychange', done)
      window.removeEventListener('focus', done)
      resolve()
    }
    document.addEventListener('visibilitychange', done)
    window.addEventListener('focus', done)
  })
}

/**
 * Reads the saved check, and the wines when another window had it, then goes on with its Claude pass
 * whenever the app is in view. Keeps the lock while reading fails, retrying each time the app is shown.
 */
async function own(): Promise<void> {
  reading = true
  for (;;) {
    try {
      if (check.elsewhere) await reloadStore()
      check.state = (await db.getCheck()) ?? null
      if (check.state) await Promise.all([loadRegions(), loadTexts()])
      break
    } catch (e) {
      console.error('Reading the check failed', e)
      await shown()
    }
  }
  reading = false
  check.elsewhere = false
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', reload)
  window.addEventListener('online', wake)
  let revision = photoTextRevision()
  $effect.root(() => {
    $effect(() => {
      if (photoTextRevision() === revision) return
      revision = photoTextRevision()
      if (untrack(() => check.state)) loadTexts().catch((e) => console.error('Reading the photo texts failed', e))
    })
    // A wine this run checked goes back in the queue when edited while the pass is ongoing.
    $effect(() => {
      const state = check.state
      if (!ongoing(state?.run ?? null)) return
      const hashes = new Map(store.wines.map((w) => [w.id, applying.has(w.id) ? (state!.checked[w.id]?.hash ?? '') : hashOf(w)]))
      const current = $state.snapshot(state!)
      const next = requeueStale(current, hashes, Date.now())
      if (next !== current) save(next)
    })
  })
  wake()
}

const LOCK = 'wine-track-check'

/**
 * Takes the check lock for the window's lifetime, never yielding it, so the check runs in one window
 * only. When another window has it, waits for that window to close and takes the check over then.
 */
export async function initCheck(): Promise<void> {
  reading = true
  const locks = navigator.locks
  if (!locks) return own()
  let owning: Promise<void> = Promise.resolve()
  const hold = (): Promise<never> => {
    owning = own()
    return owning.then(() => new Promise<never>(() => {}))
  }
  const free = await new Promise<boolean>((resolve) => {
    locks
      .request(LOCK, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        return lock ? hold() : null
      })
      .catch((e) => console.error('Taking the check failed', e))
  })
  if (free) return owning
  check.elsewhere = true
  reading = false
  locks.request(LOCK, hold).catch((e) => console.error('Taking the check over failed', e))
}

/** Runs the local checks, starting a new check that drops the earlier answers and dismissals. */
export async function startCheck(): Promise<void> {
  call?.abort()
  await save(newCheck(Date.now()))
  await Promise.all([loadRegions(), loadTexts()])
}

/** The wines a Claude pass over `scope` checks. */
export function scopeIds(scope: Scope): string[] {
  return scopeWines(store.wines, scope, new Set(findings.keys()), check.state?.checked ?? {}, hashOf)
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
  save({ ...state, dismissed: { ...state.dismissed, [wineId]: dismiss(state.dismissed[wineId], hashOf(wine), keys) } })
}

/**
 * Saves the accepted rows to the wine through the normal save path, keeping the rest of Claude's answer
 * current for the wine as saved, then dismisses what was reviewed. False when the save failed or the
 * wine changed meanwhile.
 */
export async function applyRows(wineId: string, rows: ReviewRow[]): Promise<boolean> {
  const wine = store.wines.find((w) => w.id === wineId)
  if (!wine) return false
  const before = hashOf(wine)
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
  await save(afterReview($state.snapshot(check.state), wineId, before, hashOf(saved), reviewed, Date.now()))
  return true
}
