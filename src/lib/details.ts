import { mergeAging, NO_AGING, webUrl } from './aging'
import { foundAging, readGrapeLookup, type DetailsLookup, type WineDraft } from './extract'
import { cleanShares, sameShares } from './grapes'
import { suggestions, type Suggestion } from './review'
import type { Aging, Wine } from './types'

/** A market value per bottle a lookup found, in the currency it was asked in. */
export interface ValueFound {
  amount: number
  confidence: 'listed-price' | 'estimate'
  /** An http(s) link to the page the price comes from, or null. */
  sourceUrl: string | null
}

/** What a details lookup proposes for a wine; every part waits for the user's review. */
export interface DetailsFound {
  suggestions: Suggestion[]
  /** The page that states the suggested grapes, or null. */
  grapesSource: string | null
  /** The suggested grapes are the appellation's usual blend, not confirmed for this wine. */
  grapesTypical: boolean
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

/**
 * The suggestions, drinking window and value a details lookup answers for `draft`, whose saved
 * window and value are `saved`. A window or value that would change nothing is left out.
 */
export function readDetails(draft: WineDraft, saved: Saved, data: DetailsLookup, currency: string): DetailsFound {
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
  const list = suggestions(draft, completed, 'claude').map((s) => (s.field === 'grapes' ? { ...s, grapeShares: completed.grapeShares } : s))
  // Shares a source states for the grapes already listed are worth a suggestion too.
  if (!list.some((s) => s.field === 'grapes') && !sameShares(completed.grapeShares, draft.grapeShares)) {
    list.unshift({ field: 'grapes', value: completed.grapes, grapeShares: completed.grapeShares, source: 'claude', status: 'pending', edited: false })
  }
  // The taste profile is left to the drinking-window lookup, whose editor shows it.
  const aging = foundAging({ ...data.aging, profile: null })
  const value = readValue(data.value, currency)
  const grapesShown = list.some((s) => s.field === 'grapes')
  return {
    suggestions: list,
    grapesSource: grapesShown ? grapes.sourceUrl : null,
    grapesTypical: grapesShown && typical,
    aging: aging && changesAging(saved, aging) ? aging : null,
    value: value && value.amount !== saved.value ? value : null,
  }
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
