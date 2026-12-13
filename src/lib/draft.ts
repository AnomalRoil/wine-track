import { sameShares, type GrapeShares } from './grapes'
import { nameWithoutSite, splitSite } from './place'
import { identity, nameKey } from './text'
import { STANDARD_SIZE_CL, type Wine, type WineColor } from './types'

export { identity, nameKey }

/** Editable form fields of a wine, before it gets an id and a photo. */
export interface WineDraft {
  name: string
  producer: string
  vintage: number | null
  grapes: string[]
  grapeShares: GrapeShares
  region: string
  appellation: string
  site: string
  designation: string
  country: string
  color: WineColor
  sizeCl: number
  tags: string[]
  /** LWIN7 code, set when the wine was picked from the wine names database. */
  lwin: string | null
}

export function emptyDraft(): WineDraft {
  return {
    name: '',
    producer: '',
    vintage: null,
    grapes: [],
    grapeShares: {},
    region: '',
    appellation: '',
    site: '',
    designation: '',
    country: '',
    color: 'red',
    sizeCl: STANDARD_SIZE_CL,
    tags: [],
    lwin: null,
  }
}

function sameField(key: PropertyKey, a: unknown, b: unknown): boolean {
  if (key === 'grapeShares' && a && b && typeof a === 'object' && typeof b === 'object') {
    return sameShares(a as GrapeShares, b as GrapeShares)
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The fields of `draft` that differ from `opened`, the draft as an editor opened it. */
export function changedFields<T extends object>(draft: T, opened: T): Partial<T> {
  const keys = Object.keys(draft) as (keyof T)[]
  return Object.fromEntries(keys.filter((k) => !sameField(k, draft[k], opened[k])).map((k) => [k, draft[k]])) as Partial<T>
}

/** Identity used to detect duplicates: same name, producer, vintage and bottle size. */
export function wineKey(w: Pick<WineDraft, 'name' | 'producer' | 'vintage' | 'sizeCl'>): string {
  return JSON.stringify([identity(w.name), identity(w.producer), w.vintage ?? 'nv', w.sizeCl])
}

/** A wine as matchWine sees it; `name` is its matchName and `site` its site's identity. */
export interface MatchRow {
  lwin: string | null
  name: string
  site: string
  vintage: number | null
  sizeCl: number
  /** Its vintage, size or code was not understood, so they may not be its own. */
  unsure?: boolean
}

/** A wine a row can match; `names` holds every matchName it is known by. */
export interface MatchCandidate {
  lwin: string | null
  names: string[]
  site: string
  vintage: number | null
  sizeCl: number
  unsure?: boolean
}

/** What matchWine compares of a wine or draft. */
export type Matchable = Pick<WineDraft, 'name' | 'producer' | 'appellation' | 'site' | 'vintage' | 'sizeCl' | 'lwin'>

/**
 * The nameKey of `w` without a leading site, so "Plan de Dieu Grande Réserve" matches the
 * "Grande Réserve" saved before the site led the name, its village then in the appellation.
 */
function matchName(w: Matchable): string {
  const site = w.site.trim() || splitSite({ appellation: w.appellation, site: '' }).site
  return nameKey({ name: nameWithoutSite(w.name, site), producer: w.producer })
}

/** The MatchRow of a wine or draft. */
export function matchRow(w: Matchable): MatchRow {
  return { lwin: w.lwin, name: matchName(w), site: identity(w.site), vintage: w.vintage, sizeCl: w.sizeCl }
}

/** The MatchCandidate of a wine or draft, known by its own name only. */
export function matchCandidate(w: Matchable): MatchCandidate {
  return { lwin: w.lwin, names: [matchName(w)], site: identity(w.site), vintage: w.vintage, sizeCl: w.sizeCl }
}

/**
 * The candidate `row` adds bottles to, or undefined for a new wine. Candidates
 * are in creation order; vintage and size must always be equal. The first
 * matching line wins:
 *
 *   row code | candidate                  | result
 *   ---------+----------------------------+--------------------------------------
 *   unsure   | any                        | new wine
 *   any      | unsure                     | new wine
 *   X        | code X, any name           | earliest such candidate
 *   X        | no code, same name         | earliest such candidate; caller gives it X
 *   none     | no code, same name         | earliest such candidate
 *   none     | any code, same name        | earliest such candidate
 *   any      | other code or other name   | new wine
 *
 * "Same name" also needs a site that does not differ: an empty site is unknown, so it fits any.
 * After a match, the caller sets a claimed code and site on the candidate and adds
 * `row.name` to its names, so later rows see them.
 */
export function matchWine<C extends MatchCandidate>(row: MatchRow, candidates: readonly C[]): C | undefined {
  if (row.unsure) return undefined
  const fits = candidates.filter((c) => !c.unsure && c.vintage === row.vintage && c.sizeCl === row.sizeCl)
  const named = fits.filter((c) => c.names.includes(row.name) && (!c.site || !row.site || c.site === row.site))
  if (row.lwin !== null) return fits.find((c) => c.lwin === row.lwin) ?? named.find((c) => c.lwin === null)
  return named.find((c) => c.lwin === null) ?? named[0]
}

/** A wine of the collection that `draft` repeats, by the rule of matchWine. */
export function duplicateOf(draft: WineDraft, wines: Wine[]): Wine | undefined {
  const candidates = wines.map((wine) => ({ ...matchCandidate(wine), wine }))
  return matchWine(matchRow(draft), candidates)?.wine
}
