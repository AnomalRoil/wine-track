import { matchCandidate, matchRow, matchWine, type WineDraft } from './draft'
import { sharesTotal } from './grapes'
import { MAX_PHOTOS } from './photos'
import { splitSite } from './place'
import { identity } from './text'
import type { Wine } from './types'

export const SEVERITIES = ['high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

export type FindingReason =
  | 'vintage-missing'
  | 'vintage-implausible'
  | 'producer-in-name'
  | 'village-in-appellation'
  | 'site-in-appellation'
  | 'region-mismatch'
  | 'duplicate'
  | 'window-before-vintage'
  | 'window-too-long'
  | 'color-missing'
  | 'shares-total'
  | 'too-many-photos'

export type FindingField = 'name' | 'vintage' | 'appellation' | 'region' | 'color' | 'grapes' | 'window' | 'photos'

/** A likely data problem of one wine, found without any network call. */
export interface Finding {
  reason: FindingReason
  field: FindingField
  severity: Severity
  /** The value in question, as stored. */
  current: string
  /** The fields that fix it; null when no fix is known. */
  fix: Partial<WineDraft> | null
  /** The wine this one repeats, for a duplicate. */
  other?: string
}

/** What the checks compare a wine against. */
export interface AuditContext {
  wines: readonly Wine[]
  year: number
  /** Region of LWIN wines by code, for the wines linked to one; absent when the database is not installed. */
  lwinRegions?: ReadonlyMap<string, string>
}

const OLDEST_VINTAGE = 1900
/** Years a drinking window may span before it looks like a typing error. */
const LONGEST_WINDOW = 60
const LONGEST_WINDOW_KEEPER = 120
/** Wines that can live for a century. */
const KEEPERS = new Set<Wine['color']>(['sparkling', 'fortified', 'sweet'])

/** The appellation regions most wines of the collection give, by appellation identity, when at least two agree. */
function regionTable(wines: readonly Wine[]): Map<string, { region: string; count: number; total: number }> {
  const counts = new Map<string, Map<string, { region: string; count: number }>>()
  for (const w of wines) {
    const appellation = identity(w.appellation)
    const region = identity(w.region)
    if (!appellation || !region || appellation === region) continue
    const regions = counts.get(appellation) ?? new Map()
    counts.set(appellation, regions)
    const entry = regions.get(region) ?? { region: w.region.trim(), count: 0 }
    regions.set(region, { ...entry, count: entry.count + 1 })
  }
  const table = new Map<string, { region: string; count: number; total: number }>()
  for (const [appellation, regions] of counts) {
    const all = [...regions.values()]
    const top = all.reduce((a, b) => (b.count > a.count ? b : a))
    table.set(appellation, { ...top, total: all.reduce((n, r) => n + r.count, 0) })
  }
  return table
}

/** The words of `s` with where each starts and ends. */
function words(s: string): { word: string; start: number; end: number }[] {
  return [...s.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ word: identity(m[0]), start: m.index, end: m.index + m[0].length }))
}

/** `name` without `producer` when it repeats its words in a row, or null. */
function withoutProducer(name: string, producer: string): string | null {
  const own = words(name)
  const theirs = words(producer).map((w) => w.word)
  if (theirs.length === 0 || theirs.length >= own.length) return null
  for (let i = 0; i + theirs.length <= own.length; i++) {
    if (!theirs.every((w, j) => own[i + j].word === w)) continue
    const rest = `${name.slice(0, own[i].start)} ${name.slice(own[i + theirs.length - 1].end)}`
      .replace(/\s+/g, ' ')
      .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    return rest || null
  }
  return null
}

/** `appellation` without a trailing `site`, or null when it does not end with it. */
function withoutSite(appellation: string, site: string): string | null {
  const a = appellation.trim()
  const s = site.trim()
  if (!s || identity(a).length !== a.length) return null
  if (!identity(a).endsWith(` ${identity(s)}`)) return null
  const rest = a.slice(0, a.length - s.length).replace(/[\s,–—-]+$/, '')
  return rest || null
}

function check(wine: Wine, ctx: AuditContext, regions: ReturnType<typeof regionTable>, candidates: ReturnType<typeof dupCandidates>): Finding[] {
  const out: Finding[] = []
  const add = (f: Omit<Finding, 'fix'> & { fix?: Finding['fix'] }) => out.push({ fix: null, ...f })
  const { vintage } = wine

  if (vintage === null) {
    add({ reason: 'vintage-missing', field: 'vintage', severity: 'low', current: '' })
  } else if (vintage < OLDEST_VINTAGE || vintage > ctx.year + 1) {
    add({ reason: 'vintage-implausible', field: 'vintage', severity: 'high', current: String(vintage) })
  }

  const name = withoutProducer(wine.name, wine.producer)
  if (name) add({ reason: 'producer-in-name', field: 'name', severity: 'medium', current: wine.name, fix: { name } })

  const split = splitSite({ appellation: wine.appellation, site: wine.site })
  if (identity(split.appellation) !== identity(wine.appellation)) {
    const fix = identity(split.site) === identity(wine.site) ? { appellation: split.appellation } : split
    add({ reason: 'village-in-appellation', field: 'appellation', severity: 'medium', current: wine.appellation, fix })
  } else {
    const appellation = withoutSite(wine.appellation, wine.site)
    if (appellation) add({ reason: 'site-in-appellation', field: 'appellation', severity: 'medium', current: wine.appellation, fix: { appellation } })
  }

  const lwinRegion = wine.lwin ? ctx.lwinRegions?.get(wine.lwin) : undefined
  const usual = regions.get(identity(wine.appellation))
  const own = identity(wine.region)
  if (lwinRegion) {
    if (identity(lwinRegion) !== own) add({ reason: 'region-mismatch', field: 'region', severity: own ? 'medium' : 'low', current: wine.region, fix: { region: lwinRegion } })
  } else if (own && usual && identity(usual.region) !== own && usual.count >= 2 && usual.count > usual.total / 2) {
    add({ reason: 'region-mismatch', field: 'region', severity: 'medium', current: wine.region, fix: { region: usual.region } })
  }

  const twin = matchWine(matchRow(wine), candidates.filter((c) => c.wine.id !== wine.id))?.wine
  if (twin) add({ reason: 'duplicate', field: 'name', severity: 'medium', current: wine.name, other: twin.id })

  const window = [wine.drinkFrom, wine.peakFrom, wine.peakUntil, wine.drinkUntil].filter((y) => y !== null)
  if (window.length > 0) {
    const first = Math.min(...window)
    const last = Math.max(...window)
    const current = `${wine.drinkFrom ?? '…'}–${wine.drinkUntil ?? '…'}`
    if (vintage !== null && first < vintage) {
      add({ reason: 'window-before-vintage', field: 'window', severity: 'high', current })
    } else if (last - (vintage ?? first) > (KEEPERS.has(wine.color) ? LONGEST_WINDOW_KEEPER : LONGEST_WINDOW)) {
      add({ reason: 'window-too-long', field: 'window', severity: 'medium', current })
    }
  }

  if (wine.color === 'other') add({ reason: 'color-missing', field: 'color', severity: 'low', current: '' })

  const total = sharesTotal(wine.grapes, wine.grapeShares)
  const allShared = wine.grapes.length > 0 && wine.grapes.every((g) => Object.hasOwn(wine.grapeShares, g))
  if (total !== null && (total > 100 || (allShared && total !== 100))) {
    add({ reason: 'shares-total', field: 'grapes', severity: 'medium', current: `${total}%` })
  }

  if (wine.photoIds.length > MAX_PHOTOS) add({ reason: 'too-many-photos', field: 'photos', severity: 'low', current: String(wine.photoIds.length) })
  return out
}

function dupCandidates(wines: readonly Wine[]) {
  return wines.map((wine) => ({ ...matchCandidate(wine), wine }))
}

/** The findings of every wine with at least one, by wine id. */
export function audit(ctx: AuditContext): Map<string, Finding[]> {
  const regions = regionTable(ctx.wines)
  const candidates = dupCandidates(ctx.wines)
  const out = new Map<string, Finding[]>()
  for (const wine of ctx.wines) {
    const found = check(wine, ctx, regions, candidates)
    if (found.length > 0) out.set(wine.id, found)
  }
  return out
}

/** The findings of `wine` against the collection in `ctx`. */
export function auditWine(wine: Wine, ctx: AuditContext): Finding[] {
  return check(wine, ctx, regionTable(ctx.wines), dupCandidates(ctx.wines))
}
