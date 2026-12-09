import { sameShares, type GrapeShares } from './grapes'
import { STANDARD_SIZE_CL, type Wine, type WineColor } from './types'

/** Editable form fields of a wine, before it gets an id and a photo. */
export interface WineDraft {
  name: string
  producer: string
  vintage: number | null
  grapes: string[]
  grapeShares: GrapeShares
  region: string
  appellation: string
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

/**
 * Compares names ignoring case, spacing and accents on Latin letters (Château = Chateau).
 * Unlike fold, it keeps every script's letters apart, including marks that change a
 * non-Latin letter (は ≠ ば).
 */
export function identity(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Identity used to detect duplicates: same name, producer, vintage and bottle size. */
export function wineKey(w: Pick<WineDraft, 'name' | 'producer' | 'vintage' | 'sizeCl'>): string {
  return JSON.stringify([identity(w.name), identity(w.producer), w.vintage ?? 'nv', w.sizeCl])
}

/** Name and producer as matchWine compares them. */
export function nameKey(w: Pick<WineDraft, 'name' | 'producer'>): string {
  return JSON.stringify([identity(w.name), identity(w.producer)])
}

/** A wine as matchWine sees it; `name` is its nameKey. */
export interface MatchRow {
  lwin: string | null
  name: string
  vintage: number | null
  sizeCl: number
  /** Its vintage, size or code was not understood, so they may not be its own. */
  unsure?: boolean
}

/** A wine a row can match; `names` holds every nameKey it is known by. */
export interface MatchCandidate {
  lwin: string | null
  names: string[]
  vintage: number | null
  sizeCl: number
  unsure?: boolean
}

type Matchable = Pick<WineDraft, 'name' | 'producer' | 'vintage' | 'sizeCl' | 'lwin'>

/** The MatchRow of a wine or draft. */
export function matchRow(w: Matchable): MatchRow {
  return { lwin: w.lwin, name: nameKey(w), vintage: w.vintage, sizeCl: w.sizeCl }
}

/** The MatchCandidate of a wine or draft, known by its own name only. */
export function matchCandidate(w: Matchable): MatchCandidate {
  return { lwin: w.lwin, names: [nameKey(w)], vintage: w.vintage, sizeCl: w.sizeCl }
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
 * After a match, the caller sets a claimed code on the candidate and adds
 * `row.name` to its names, so later rows see both.
 */
export function matchWine<C extends MatchCandidate>(row: MatchRow, candidates: readonly C[]): C | undefined {
  if (row.unsure) return undefined
  const fits = candidates.filter((c) => !c.unsure && c.vintage === row.vintage && c.sizeCl === row.sizeCl)
  const named = fits.filter((c) => c.names.includes(row.name))
  if (row.lwin !== null) return fits.find((c) => c.lwin === row.lwin) ?? named.find((c) => c.lwin === null)
  return named.find((c) => c.lwin === null) ?? named[0]
}

/** A wine of the collection that `draft` repeats, by the rule of matchWine. */
export function duplicateOf(draft: WineDraft, wines: Wine[]): Wine | undefined {
  const candidates = wines.map((wine) => ({ ...matchCandidate(wine), wine }))
  return matchWine(matchRow(draft), candidates)?.wine
}
