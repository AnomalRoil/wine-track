import { mergeAging, NO_AGING, webUrl, WINDOW_KEYS } from './aging'
import { changedFields, identity, type WineDraft } from './draft'
import { foundAging, readGrapeLookup, type DetailsLookup } from './extract'
import { cleanShares, sameShares } from './grapes'
import { splitSite } from './place'
import { applySuggestions, REVIEW_FIELDS, suggestions, type ReviewField, type Suggestion, type SuggestionSource } from './review'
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

/** The drinking window and value per bottle a wine's editor holds beside its WineDraft. */
export type Extras = Aging & Pick<Wine, 'value'>

/** The window and value of `wine`, as its editor starts from. */
export function extrasOf(wine: Wine): Extras {
  const extras = { value: wine.value } as Extras
  for (const key of Object.keys(NO_AGING) as (keyof Aging)[]) Object.assign(extras, { [key]: wine[key] })
  return extras
}

/** Aging fields that only make sense together, such as both serving bounds. */
const AGING_UNITS: (keyof Aging)[][] = [[...WINDOW_KEYS, 'windowSource'], ['servingMinC', 'servingMaxC']]

/**
 * The fields of `extras` that differ from `opened`. A window or serving range that changed at all comes whole,
 * so saving it never mixes its bounds with ones another save stored meanwhile.
 */
export function changedExtras(extras: Extras, opened: Extras): Partial<Extras> {
  const changed = changedFields(extras, opened)
  for (const unit of AGING_UNITS) if (unit.some((key) => key in changed)) for (const key of unit) Object.assign(changed, { [key]: extras[key] })
  return changed
}

function agingChanges(current: Aging, found: Aging): (keyof Aging)[] {
  return Object.keys(changedFields(mergeAging(current, found), current)) as (keyof Aging)[]
}

/** The suggestions, drinking window and value a details lookup answers for `draft`. */
export function readDetails(draft: WineDraft, data: DetailsLookup, currency: string): DetailsFound {
  const completed = { ...draft }
  const grapes = readGrapeLookup(data.grapes)
  // A typical blend only fills an empty list: it never contradicts grapes the user entered.
  const typical = data.grapes.confidence === 'typical-blend'
  if (grapes.grapes.length > 0 && !(typical && draft.grapes.length > 0)) {
    completed.grapes = grapes.grapes
    // A share the source does not state keeps the one the user entered, whatever the spelling found.
    const entered = Object.entries(draft.grapeShares).flatMap(([name, share]) =>
      grapes.grapes.filter((g) => identity(g) === identity(name)).map((g) => [g, share]),
    )
    completed.grapeShares = cleanShares(grapes.grapes, { ...Object.fromEntries(entered), ...grapes.grapeShares })
  }
  const region = data.region?.trim() || draft.region
  const { appellation, site } = splitSite({ appellation: data.appellation ?? '', site: data.site?.trim() || draft.site })
  completed.region = region
  if (appellation && identity(appellation) !== identity(region)) completed.appellation = appellation
  completed.site = site
  completed.designation = data.designation?.trim() || draft.designation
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
  const aging = found && agingChanges(NO_AGING, found).length > 0 ? found : null
  const value = readValue(data.value, currency)
  return { suggestions: list, aging, value }
}

/** Draft fields a collection check can correct besides the review fields. */
export const FIX_FIELDS = ['name', 'producer', 'vintage'] as const
export type FixField = (typeof FIX_FIELDS)[number]

/** One finding of a details lookup or collection check under review, and whether applying the review takes it. */
export type ReviewRow =
  | { kind: 'field'; suggestion: Suggestion; accepted: boolean }
  | { kind: 'fix'; field: FixField; value: WineDraft[FixField]; source: SuggestionSource; accepted: boolean }
  | { kind: 'aging'; found: Aging; accepted: boolean }
  | { kind: 'value'; found: ValueFound; accepted: boolean }

/** Whether `field` holds nothing yet in `draft`, so a lookup fills it rather than replacing a value. */
export function isEmpty(draft: WineDraft, field: ReviewField): boolean {
  const value = draft[field]
  // 'other' is the color a wine gets when none is known.
  if (field === 'color') return value === 'other'
  return value === null || value.length === 0 || (typeof value === 'string' && value.trim() === '')
}

/**
 * The rows to review for what `found` and an LWIN match propose against `draft` and the window
 * and value `current` holds, in form order. A row that only fills empty fields starts accepted;
 * one that replaces a value does not.
 */
export function reviewRows(draft: WineDraft, current: Extras, found: DetailsFound, lwin: readonly Suggestion[]): ReviewRow[] {
  // The web answer wins over the LWIN match for a field both propose.
  const proposed = [...found.suggestions, ...lwin.filter((l) => !found.suggestions.some((s) => s.field === l.field))]
  const rows: ReviewRow[] = REVIEW_FIELDS.flatMap((field) =>
    proposed.filter((s) => s.field === field).map((s) => ({ kind: 'field' as const, suggestion: s, accepted: isEmpty(draft, field) })),
  )
  if (found.aging) {
    const changes = agingChanges(current, found.aging)
    if (changes.length > 0) rows.push({ kind: 'aging', found: found.aging, accepted: changes.every((k) => current[k] === null) })
  }
  if (found.value && found.value.amount !== current.value) rows.push({ kind: 'value', found: found.value, accepted: current.value === null })
  return rows
}

/** The draft and extras with the accepted `rows` written in, the window merged as the aging lookup merges. */
export function applyRows(draft: WineDraft, extras: Extras, rows: readonly ReviewRow[]): { draft: WineDraft; extras: Extras } {
  const accepted = rows.filter((r) => r.accepted)
  // Fixes first, so a site filling an empty one leads the corrected name.
  let fixed = draft
  for (const row of accepted) if (row.kind === 'fix') fixed = { ...fixed, [row.field]: row.value }
  const next = applySuggestions(
    fixed,
    accepted.filter((r) => r.kind === 'field').map((r) => r.suggestion),
  )
  let nextExtras = { ...extras }
  for (const row of accepted) {
    if (row.kind === 'aging') nextExtras = { ...nextExtras, ...mergeAging(nextExtras, row.found) }
    else if (row.kind === 'value') nextExtras.value = row.found.amount
  }
  return { draft: next, extras: nextExtras }
}

/** The patch recording `value` as a wine's value on `date`, one history point per day; empty when unchanged. */
export function valuePatch(wine: Pick<Wine, 'value' | 'valueHistory'>, value: number | null, date: string): Partial<Wine> {
  if (value === wine.value) return {}
  return { value, valueHistory: [...wine.valueHistory.filter((p) => p.date !== date), { date, value }] }
}
