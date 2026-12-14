import { audit, auditWine, type AuditContext, type Finding } from './audit'
import { checkWine } from './checkAi'
import {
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
import { applyReview, dismiss, reviewWine, rowKey, type WineReview } from './checkReview'
import * as db from './db'
import type { ReviewRow } from './details'
import { t } from './i18n.svelte'
import { findLwin } from './lwinData.svelte'
import { photoTexts } from './photoDraft.svelte'
import { serial } from './serial'
import { settings } from './settings.svelte'
import { patchWine, store } from './store.svelte'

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
    const review = reviewWine(wine, found, checked, state.dismissed[wine.id], settings.currency)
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

/** Sets the state at once, so the next step reads it, and saves it in turn. */
function commit(next: CheckState | null): Promise<void> {
  const before = check.state?.run?.status
  check.state = next
  if (next?.run?.status === 'done' && before === 'running') finish()
  const saved = next ? $state.snapshot(next) : null
  return writes(() => (saved ? db.putCheck(saved) : db.deleteCheck())).catch((e) => console.error('Saving the check failed', e))
}

function finish() {
  check.finished = true
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(t('check.finished'))
    } catch {
      // Some mobile browsers only show notifications from a service worker; the in-app notice remains.
    }
  }
}

async function loadRegions(): Promise<void> {
  const codes = [...new Set(store.wines.flatMap((w) => (w.lwin ? [w.lwin] : [])))]
  const found = await findLwin(codes)
  lwinRegions = new Map(found.flatMap((w) => (w?.region ? [[w.lwin, w.region] as const] : [])))
}

let controller: AbortController | null = null
let driving = false

/** Runs the Claude pass while it is running and the app is in view. */
function kick(): void {
  if (driving || !store.loaded || check.state?.run?.status !== 'running' || document.visibilityState !== 'visible') return
  driving = true
  controller = new AbortController()
  const signal = controller.signal
  drive({
    state: () => (check.state ? $state.snapshot(check.state) : null),
    commit,
    check: async (wineId) => {
      const wine = $state.snapshot(store.wines.find((w) => w.id === wineId)!)
      const texts = await photoTexts(wine.photoIds)
      return checkWine(settings, check.state!.run!.model, wine, {
        currency: settings.currency,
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
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
  })
    .catch((e) => {
      console.error('The collection check failed', e)
      // Stops rather than retrying the same failure at once.
      if (check.state) commit(stopRun($state.snapshot(check.state), 'error', Date.now()))
    })
    .finally(() => {
      driving = false
      // Resumed, or started again, while the last answer was coming.
      kick()
    })
}

/** Reads the saved check and goes on with its Claude pass whenever the app is in view. */
export async function initCheck(): Promise<void> {
  check.state = (await db.getCheck()) ?? null
  if (check.state) await loadRegions()
  document.addEventListener('visibilitychange', kick)
  $effect.root(() => {
    // A wine edited since Claude checked it goes back in the queue while the pass is ongoing.
    $effect(() => {
      const state = check.state
      if (!ongoing(state?.run ?? null)) return
      const hashes = new Map(store.wines.map((w) => [w.id, wineHash(w)]))
      const current = $state.snapshot(state!)
      const next = requeueStale(current, hashes, Date.now())
      if (next !== current) commit(next)
    })
  })
  kick()
}

/** Runs the local checks, starting a new check. */
export async function startCheck(): Promise<void> {
  controller?.abort()
  await commit(newCheck(check.state ? $state.snapshot(check.state) : null, Date.now()))
  await loadRegions()
}

/** The wines a Claude pass over `scope` checks. */
export function scopeIds(scope: Scope): string[] {
  return scopeWines(store.wines, scope, new Set(findings.keys()), check.state?.lastChecked ?? {})
}

export function startClaude(scope: Scope): void {
  if (!check.state) return
  commit(startRun($state.snapshot(check.state), scopeIds(scope), scope, settings.model, Date.now()))
  kick()
}

export function pauseCheck(): void {
  if (check.state) commit(pauseRun($state.snapshot(check.state), Date.now()))
}

export function resumeCheck(): void {
  if (!check.state) return
  commit(resumeRun($state.snapshot(check.state), Date.now()))
  kick()
}

export function cancelCheck(): void {
  if (!check.state) return
  controller?.abort()
  commit(cancelRun($state.snapshot(check.state), Date.now()))
}

export function clearCheck(): void {
  controller?.abort()
  check.finished = false
  commit(null)
}

/** Hides `keys` of a wine's findings until the wine changes. */
export function dismissFindings(wineId: string, keys: string[]): void {
  const wine = store.wines.find((w) => w.id === wineId)
  if (!check.state || !wine) return
  const state = $state.snapshot(check.state)
  commit({ ...state, dismissed: { ...state.dismissed, [wineId]: dismiss(state.dismissed[wineId], wine, keys) } })
}

/**
 * Saves the accepted rows to the wine through the normal save path, then dismisses the rejected ones
 * for the wine as saved. False when the save failed or the wine changed meanwhile.
 */
export async function applyRows(wineId: string, rows: ReviewRow[]): Promise<boolean> {
  const wine = store.wines.find((w) => w.id === wineId)
  if (!wine) return false
  const patch = applyReview($state.snapshot(wine), rows)
  if (Object.keys(patch).length > 0 && (await patchWine(wineId, () => patch)) !== 'saved') return false
  dismissFindings(wineId, rows.filter((r) => !r.accepted).map(rowKey))
  return true
}
