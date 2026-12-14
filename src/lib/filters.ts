import { lastYear, phaseOf, urgency, type Phase } from './aging'
import { matchesSearch } from './search'
import { bottlesOf, tastedOnly, type Stock } from './stock'
import { identity } from './text'
import type { Tasting, Wine, WineColor } from './types'

/** Collection data a filter or sort needs besides the wines themselves. */
export interface FilterContext {
  tastings: Tasting[]
  stock: Stock
  /** Average price paid per bottle, by wine id. */
  buyPrices: Map<string, number>
  /** Current year, for drinking phases. */
  year: number
}

export interface WineFilter {
  search: string
  colors: WineColor[]
  vintageMin: number | null
  vintageMax: number | null
  grape: string | null
  /** A region or an appellation; matches wines naming it as either. */
  region: string | null
  minRating: number | null
  ownedOnly: boolean
  wishedOnly: boolean
  /** Only wines with a tasting and no movement. */
  tastedOnly: boolean
  /** Only wines with bottles in this cellar. */
  cellarId: string | null
  tag: string | null
  phases: Phase[]
}

export function emptyFilter(): WineFilter {
  return {
    search: '',
    colors: [],
    vintageMin: null,
    vintageMax: null,
    grape: null,
    region: null,
    minRating: null,
    ownedOnly: false,
    wishedOnly: false,
    tastedOnly: false,
    cellarId: null,
    tag: null,
    phases: [],
  }
}

export function isFilterActive(f: WineFilter): boolean {
  return (
    f.search !== '' ||
    f.colors.length > 0 ||
    f.vintageMin !== null ||
    f.vintageMax !== null ||
    f.grape !== null ||
    f.region !== null ||
    f.minRating !== null ||
    f.ownedOnly ||
    f.wishedOnly ||
    f.tastedOnly ||
    f.cellarId !== null ||
    f.tag !== null ||
    f.phases.length > 0
  )
}

export function avgRating(tastings: Tasting[]): number | null {
  if (tastings.length === 0) return null
  return tastings.reduce((sum, t) => sum + t.rating, 0) / tastings.length
}

function ratingsByWine(tastings: Tasting[]): Map<string, number> {
  const grouped = new Map<string, Tasting[]>()
  for (const t of tastings) {
    const list = grouped.get(t.wineId)
    if (list) list.push(t)
    else grouped.set(t.wineId, [t])
  }
  const avg = new Map<string, number>()
  for (const [wineId, list] of grouped) avg.set(wineId, avgRating(list)!)
  return avg
}

function hasName(names: string[], name: string): boolean {
  const k = identity(name)
  return names.some((n) => identity(n) === k)
}

export function filterWines(wines: Wine[], ctx: FilterContext, f: WineFilter): Wine[] {
  const ratings = f.minRating !== null ? ratingsByWine(ctx.tastings) : null
  const tasted = f.tastedOnly ? tastedOnly(ctx.stock, ctx.tastings) : null
  return wines.filter((w) => {
    if (f.ownedOnly && bottlesOf(ctx.stock, w.id) <= 0) return false
    if (f.wishedOnly && !w.wished) return false
    if (tasted && !tasted.has(w.id)) return false
    if (f.cellarId !== null && bottlesOf(ctx.stock, w.id, f.cellarId) <= 0) return false
    if (f.tag !== null && !hasName(w.tags, f.tag)) return false
    if (f.colors.length > 0 && !f.colors.includes(w.color)) return false
    if (f.vintageMin !== null && (w.vintage === null || w.vintage < f.vintageMin)) return false
    if (f.vintageMax !== null && (w.vintage === null || w.vintage > f.vintageMax)) return false
    if (f.grape !== null && !hasName(w.grapes, f.grape)) return false
    if (f.region !== null && !hasName([w.region.trim(), w.appellation.trim()], f.region)) return false
    if (f.phases.length > 0) {
      const phase = phaseOf(w, ctx.year)
      if (phase === null || !f.phases.includes(phase)) return false
    }
    if (ratings) {
      const r = ratings.get(w.id)
      if (r === undefined || r < f.minRating!) return false
    }
    if (!matchesSearch([w.name, w.producer, w.appellation, w.site, w.designation, w.region, w.country, ...w.grapes, ...w.tags, w.vintage], f.search)) return false
    return true
  })
}

/** Phases the "Drink now" chip selects. */
export const DRINK_NOW: readonly Phase[] = ['maturity', 'peak', 'decline']

/** Filter options with at least one matching wine, plus those the filter has selected. Names are keyed by `identity`. */
export interface FilterOptions {
  owned: boolean
  tasted: boolean
  wished: boolean
  colors: Set<WineColor>
  phases: Set<Phase>
  grapes: Set<string>
  /** Regions and appellations. */
  regions: Set<string>
  tags: Set<string>
  cellars: Set<string>
  vintage: boolean
  /** Highest rating the minimum-rating slider can select and still match, in half stars; 0 when it can match nothing. */
  maxRating: number
}

/**
 * Options of `f` that would match at least one of `wines` if selected on their own. An option `f` selects
 * stays available even when it matches nothing, so it can be turned off.
 */
export function filterOptions(wines: Wine[], ctx: FilterContext, f: WineFilter): FilterOptions {
  const ratings = ratingsByWine(ctx.tastings)
  const tasted = tastedOnly(ctx.stock, ctx.tastings)
  const o: FilterOptions = {
    owned: f.ownedOnly,
    tasted: f.tastedOnly,
    wished: f.wishedOnly,
    colors: new Set(f.colors),
    phases: new Set(f.phases),
    grapes: new Set(f.grape !== null ? [identity(f.grape)] : []),
    regions: new Set(f.region !== null ? [identity(f.region)] : []),
    tags: new Set(f.tag !== null ? [identity(f.tag)] : []),
    cellars: new Set(f.cellarId !== null ? [f.cellarId] : []),
    vintage: f.vintageMin !== null || f.vintageMax !== null,
    maxRating: f.minRating ?? 0,
  }
  let best = 0
  for (const w of wines) {
    if (bottlesOf(ctx.stock, w.id) > 0) o.owned = true
    for (const [id, n] of ctx.stock.get(w.id) ?? []) if (n > 0) o.cellars.add(id)
    if (tasted.has(w.id)) o.tasted = true
    if (w.wished) o.wished = true
    o.colors.add(w.color)
    const phase = phaseOf(w, ctx.year)
    if (phase !== null) o.phases.add(phase)
    for (const g of w.grapes) o.grapes.add(identity(g))
    for (const t of w.tags) o.tags.add(identity(t))
    for (const r of [w.region, w.appellation]) if (r.trim()) o.regions.add(identity(r))
    if (w.vintage !== null) o.vintage = true
    best = Math.max(best, ratings.get(w.id) ?? 0)
  }
  o.maxRating = Math.max(o.maxRating, Math.floor(best * 2) / 2)
  return o
}

export const SORT_KEYS = ['recent', 'name', 'vintage', 'rating', 'value', 'buyPrice', 'urgency'] as const
export type SortKey = (typeof SORT_KEYS)[number]

/** Sorts by a number, highest first, with wines lacking it last. */
function byDescending(wines: Wine[], of: (w: Wine) => number | null | undefined): Wine[] {
  return wines.sort((a, b) => (of(b) ?? -Infinity) - (of(a) ?? -Infinity))
}

export function sortWines(wines: Wine[], ctx: FilterContext, key: SortKey): Wine[] {
  const sorted = [...wines]
  switch (key) {
    case 'recent':
      return sorted.sort((a, b) => b.createdAt - a.createdAt)
    case 'name':
      return sorted.sort((a, b) => (a.name || a.producer).localeCompare(b.name || b.producer))
    case 'vintage':
      return byDescending(sorted, (w) => w.vintage)
    case 'rating': {
      const ratings = ratingsByWine(ctx.tastings)
      return byDescending(sorted, (w) => ratings.get(w.id))
    }
    case 'value':
      return byDescending(sorted, (w) => w.value)
    case 'buyPrice':
      return byDescending(sorted, (w) => ctx.buyPrices.get(w.id))
    case 'urgency':
      return sorted.sort(
        (a, b) => urgency(phaseOf(a, ctx.year)) - urgency(phaseOf(b, ctx.year)) || lastYear(a) - lastYear(b),
      )
  }
}

/** Distinct grape names across the collection, for the filter dropdown. */
export function distinctGrapes(wines: Wine[]): string[] {
  return distinctNames(wines.map((w) => w.grapes))
}

export function distinctTags(wines: Wine[]): string[] {
  return distinctNames(wines.map((w) => w.tags))
}

/** Designations LWIN gives to most wines, as it spells them. */
const DESIGNATIONS = ['AOP', 'AOC', 'AVA', 'DOC', 'DOCG', 'DO', 'DOCa', 'DAC', 'GI', 'IGP', 'IGT', 'PDO', 'PGI', 'Qualitätswein', 'Prädikatswein', 'VdF', 'VQA', 'WO']

/** Designations to suggest: the common ones, the `known` ones (from LWIN) and those of the collection, each spelled once, sorted. */
export function designationSuggestions(wines: Wine[], known: string[] = []): string[] {
  return distinctNames([DESIGNATIONS, known, wines.map((w) => w.designation)])
}

/** Case- and accent-insensitive union of name lists, keeping the first spelling seen, sorted. */
function distinctNames(lists: string[][]): string[] {
  const seen = new Map<string, string>()
  for (const list of lists) {
    for (const g of list) {
      const k = identity(g)
      if (k && !seen.has(k)) seen.set(k, g.trim())
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

export interface RegionEntry {
  name: string
  /** Appellations of wines in this region, sorted. */
  appellations: string[]
}

/**
 * Regions with their appellations, for the filter dropdown, merged case- and accent-insensitively
 * under the first spelling seen. An appellation without a region stands as a region,
 * unless it is listed under one: the filter matches either field.
 */
export function regionTree(wines: Wine[]): RegionEntry[] {
  const regions = new Map<string, { name: string; appellations: Map<string, string> }>()
  const add = (name: string) => {
    const k = identity(name)
    let r = regions.get(k)
    if (!r) regions.set(k, (r = { name, appellations: new Map() }))
    return r
  }
  for (const w of wines) {
    const region = w.region.trim()
    const appellation = w.appellation.trim()
    if (!region) {
      if (appellation) add(appellation)
      continue
    }
    const r = add(region)
    const k = identity(appellation)
    if (appellation && k !== identity(region) && !r.appellations.has(k)) r.appellations.set(k, appellation)
  }
  const nested = new Set([...regions.values()].flatMap((r) => [...r.appellations.keys()]))
  const sorted = (names: Iterable<string>) => [...names].sort((a, b) => a.localeCompare(b))
  return [...regions.entries()]
    .filter(([k, r]) => r.appellations.size > 0 || !nested.has(k))
    .map(([, r]) => r)
    .map((r) => ({ name: r.name, appellations: sorted(r.appellations.values()) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
