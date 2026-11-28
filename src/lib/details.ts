import { mergeAging, NO_AGING, webUrl } from './aging'
import { foundAging, readGrapeLookup, type DetailsLookup, type WineDraft } from './extract'
import { cleanShares, sameShares } from './grapes'
import { merge, pendingCount, suggestions, type Suggestion, type SuggestionStatus } from './review'
import type { Aging, Wine } from './types'

/** A market value per bottle a lookup found, in the currency it was asked in. */
export interface ValueFound {
  amount: number
  confidence: 'listed-price' | 'estimate'
  /** An http(s) link to the page the price comes from, or null. */
  sourceUrl: string | null
}

/** What a details lookup found for a wine; the window and value may match what the wine has saved. */
export interface DetailsFound {
  suggestions: Suggestion[]
  aging: Aging | null
  value: ValueFound | null
}

/** The value of `lookup` rounded to cents; null when unknown, not positive or in another currency. */
export function readValue(lookup: DetailsLookup['value'], currency: string): ValueFound | null {
  const { perBottle, confidence } = lookup
  if (confidence === 'unknown' || perBottle === null || !Number.isFinite(perBottle) || perBottle <= 0) return null
  if (lookup.currency?.trim().toUpperCase() !== currency) return null
  return { amount: Math.round(perBottle * 100) / 100, confidence, sourceUrl: webUrl(lookup.sourceUrl) }
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** What a wine has saved that a details lookup can change outside the form. */
export type Saved = Aging & Pick<Wine, 'value'>

/** The suggestions, drinking window and value a details lookup answers for `draft`. */
export function readDetails(draft: WineDraft, data: DetailsLookup, currency: string): DetailsFound {
  const completed = { ...draft }
  const grapes = readGrapeLookup(data.grapes)
  // A typical blend only fills an empty list: it never contradicts grapes the user entered.
  const typical = data.grapes.confidence === 'typical-blend'
  if (data.grapes.confidence !== 'unknown' && grapes.grapes.length > 0 && !(typical && draft.grapes.length > 0)) {
    completed.grapes = grapes.grapes
    // A share the source does not state keeps the one the user entered.
    completed.grapeShares = cleanShares(grapes.grapes, { ...draft.grapeShares, ...grapes.grapeShares })
  }
  const region = data.region?.trim() || draft.region
  const appellation = data.appellation?.trim() ?? ''
  completed.region = region
  if (appellation && !sameText(appellation, region)) completed.appellation = appellation
  completed.country = data.country?.trim() || draft.country
  if (data.color !== 'unknown') completed.color = data.color
  const about = { grapeShares: completed.grapeShares, sourceUrl: grapes.sourceUrl, typical }
  const list = suggestions(draft, completed, 'claude').map((s) => (s.field === 'grapes' ? { ...s, ...about } : s))
  // Shares a source states for the grapes already listed are worth a suggestion too.
  if (!list.some((s) => s.field === 'grapes') && !sameShares(completed.grapeShares, draft.grapeShares)) {
    list.unshift({ field: 'grapes', value: completed.grapes, ...about, source: 'claude', status: 'pending', edited: false })
  }
  // The taste profile is left to the drinking-window lookup, whose editor shows it.
  const found = foundAging({ ...data.aging, profile: null })
  // A window with no advice counts as none, so a retry keeps the one already accepted.
  const aging = found && changesAging(NO_AGING, found) ? found : null
  const value = readValue(data.value, currency)
  return {
    suggestions: list,
    aging,
    value,
  }
}

/** A finding with the user's decision on it. */
export interface Decided<T> {
  found: T
  status: SuggestionStatus
}

/** What a details lookup leaves under review. */
export interface DetailsReview {
  suggestions: Suggestion[]
  /** The draft a field goes back to when its accepted suggestion is rejected. */
  base: WineDraft
  aging: Decided<Aging> | null
  value: Decided<ValueFound> | null
}

/**
 * The review once an answer lands for the draft `now`, whose saved window and value are `saved`.
 * Suggestions accepted in `earlier` stay so they can still be rejected. `answer` is null when the
 * lookup failed; `lwin` holds what the LWIN match suggests.
 */
export function rebaseReview(now: WineDraft, saved: Saved, earlier: DetailsReview | null, answer: DetailsFound | null, lwin: Suggestion[]): DetailsReview {
  const kept = earlier?.suggestions.filter((s) => s.status === 'accepted') ?? []
  const base = { ...now }
  for (const s of kept) {
    Object.assign(base, { [s.field]: earlier!.base[s.field] })
    if (s.field === 'grapes') base.grapeShares = earlier!.base.grapeShares
  }
  return {
    suggestions: merge(kept, answer ? merge(answer.suggestions, lwin) : lwin),
    base,
    aging: answer ? refreshed(earlier?.aging ?? null, answer.aging, (a) => changesAging(saved, a)) : (earlier?.aging ?? null),
    value: answer ? refreshed(earlier?.value ?? null, answer.value, (v) => v.amount !== saved.value) : (earlier?.value ?? null),
  }
}

/**
 * What a new finding leaves under review: an earlier decision on the same finding, or an
 * accepted one when nothing was found. A finding that matches what is saved clears the review.
 */
function refreshed<T>(earlier: Decided<T> | null, found: T | null, changes: (found: T) => boolean): Decided<T> | null {
  if (found === null) return earlier?.status === 'accepted' ? earlier : null
  if (!changes(found)) return null
  return earlier && JSON.stringify(earlier.found) === JSON.stringify(found) ? earlier : { found, status: 'pending' }
}

/** True when `review` holds anything left for the user to decide. */
export function hasPending(review: DetailsReview): boolean {
  return pendingCount(review.suggestions) > 0 || review.aging?.status === 'pending' || review.value?.status === 'pending'
}

function changesAging(saved: Aging, found: Aging): boolean {
  const merged = mergeAging(saved, found)
  return (Object.keys(NO_AGING) as (keyof Aging)[]).some((k) => JSON.stringify(merged[k]) !== JSON.stringify(saved[k]))
}

/** The patch recording `value` as a wine's value on `date`, one history point per day; empty when unchanged. */
export function valuePatch(wine: Pick<Wine, 'value' | 'valueHistory'>, value: number | null, date: string): Partial<Wine> {
  if (value === wine.value) return {}
  return { value, valueHistory: [...wine.valueHistory.filter((p) => p.date !== date), { date, value }] }
}

/** What accepting a lookup's drinking window and value changes on `wine`, merged as the aging lookup merges. */
export function acceptedPatch(wine: Wine, accepted: { aging: Aging | null; value: number | null }, date: string): Partial<Wine> {
  const patch: Partial<Wine> = accepted.value === null ? {} : valuePatch(wine, accepted.value, date)
  if (accepted.aging) {
    const merged = mergeAging(wine, accepted.aging)
    for (const key of Object.keys(NO_AGING) as (keyof Aging)[]) Object.assign(patch, { [key]: merged[key] })
  }
  return patch
}
