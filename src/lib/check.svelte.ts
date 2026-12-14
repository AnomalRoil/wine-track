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
})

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

/** Tells the other windows of the app that the check was saved. */
let channel: BroadcastChannel | null = null

/** Sets the state at once, so the next step reads it, and saves it in turn; rejects with a SaveError. */
function commit(next: CheckState | null): Promise<void> {
  const finished = next?.run?.status === 'done' && check.state?.run?.status === 'running'
  check.state = next
  const saved = next ? $state.snapshot(next) : null
  return writes(() => (saved ? db.putCheck(saved) : db.deleteCheck())).then(
    () => {
      channel?.postMessage('saved')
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

/** Runs `task` while no other window of the app runs the check. */
function exclusive(task: () => Promise<void>): Promise<void> {
  return navigator.locks ? navigator.locks.request('wine-track-check', task) : task()
}

/** The check as last saved, which another window may have moved on; the one in memory when none is saved. */
async function reload(): Promise<void> {
  const saved = await writes(() => db.getCheck())
  if (saved) check.state = saved
}

/** Runs the Claude pass while it is running and the app is in view. */
function kick(): void {
  if (driving || !store.loaded || check.state?.run?.status !== 'running' || document.visibilityState !== 'visible') return
  driving = true
  exclusive(async () => {
    await reload()
    await drive({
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
      active: () => document.visibilityState === 'visible',
      hides: () => hides,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: Date.now,
    })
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

function onVisibility() {
  if (document.visibilityState === 'hidden') hides++
  wake()
}

/** Wines being saved from a review, whose answer moves to their new state once saved rather than going stale. */
const applying = new Set<string>()

/** Mirroring another window's save, whose wines and check only match once both are read. */
let syncing = $state(false)

/** Reads the saved check and goes on with its Claude pass whenever the app is in view. */
export async function initCheck(): Promise<void> {
  check.state = (await db.getCheck()) ?? null
  if (check.state) await loadRegions()
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', wake)
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('wine-track-check')
    // The wines too, which the check queue refers to: wines this window does not know would leave it.
    channel.onmessage = () => {
      syncing = true
      reloadStore()
        .then(() => db.getCheck())
        .then((saved) => (check.state = saved ?? null))
        .catch((e) => console.error('Reading the check failed', e))
        .finally(() => (syncing = false))
    }
  }
  $effect.root(() => {
    // A wine this run checked goes back in the queue when edited while the pass is ongoing.
    $effect(() => {
      if (syncing) return
      const state = check.state
      if (!ongoing(state?.run ?? null)) return
      const hashes = new Map(store.wines.map((w) => [w.id, applying.has(w.id) ? (state!.checked[w.id]?.hash ?? '') : wineHash(w)]))
      const current = $state.snapshot(state!)
      const next = requeueStale(current, hashes, Date.now())
      if (next !== current) save(next)
    })
    // Claude read the label text, so an answer goes stale when the text of one of the wine's photos changes.
    $effect(() => {
      const photos = new Set(changedPhotoTexts())
      untrack(() => {
        if (!check.state || photos.size === 0) return
        const wines = store.wines.filter((w) => w.photoIds.some((id) => photos.has(id))).map((w) => w.id)
        const current = $state.snapshot(check.state)
        const next = markStale(current, wines, Date.now())
        if (next !== current) save(next)
      })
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
