import { identity } from './text'
import type { Wine } from './types'

type Place = Pick<Wine, 'appellation' | 'region' | 'country'>

/** The appellation worth showing beside the region: '' when it is empty or repeats the region. */
export function shownAppellation(w: Pick<Wine, 'appellation' | 'region'>): string {
  const appellation = w.appellation.trim()
  return identity(appellation) === identity(w.region) ? '' : appellation
}

/** "Pauillac · Bordeaux, France", leaving out the parts a wine lacks. */
export function placeLine(w: Place): string {
  const area = [shownAppellation(w), w.region.trim()].filter(Boolean).join(' · ')
  return [area, w.country.trim()].filter(Boolean).join(', ')
}

/**
 * Appellations a label joins a village, cru or vineyard to, in their official spelling.
 * Mâcon-Villages comes before Mâcon so it stays whole.
 */
const BASES = ['Côtes du Rhône Villages', 'Beaujolais-Villages', 'Alsace Grand Cru', 'Mâcon-Villages', 'Mâcon']

/** Words that follow a base appellation without naming a place: "Mâcon Rouge", "Beaujolais-Villages Nouveau AOC". */
const NOT_PLACES = new Set([
  'villages', 'superieur', 'rouge', 'blanc', 'rose', 'clairet', 'red', 'white',
  'nouveau', 'primeur', 'aoc', 'aop', 'ac', 'vieilles', 'vignes',
])

/** Words a place name keeps in lower case: "Plan de Dieu". */
const PARTICLES = new Set(['de', 'du', 'des', 'd', 'la', 'le', 'les', 'l', 'en', 'sur', 'sous', 'et', 'au', 'aux'])

/** Articles a name may drop from a place: "Perrières" names "Les Perrières". */
const ARTICLES = new Set(['le', 'la', 'les', 'l', 'de', 'du', 'des', 'd'])

/** The words of `s`, folded, with where each starts and ends: "Mâcon-Lugny" → macon (0–5), lugny (6–11). */
function tokens(s: string): { word: string; start: number; end: number }[] {
  return [...s.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({
    word: identity(m[0]).replace(/ß/g, 'ss'),
    start: m.index,
    end: m.index + m[0].length,
  }))
}

/** The words of `s` that tell places apart, folded and joined: "Les Perrières" → "perrieres". */
function phrase(s: string): string {
  return tokens(s)
    .map((t) => t.word)
    .filter((w) => !ARTICLES.has(w))
    .join(' ')
}

/** `s` in title case when a label shouts it: "PLAN DE DIEU" → "Plan de Dieu". */
function unshouted(s: string): string {
  if (s !== s.toUpperCase()) return s
  return s.toLowerCase().replace(/[\p{L}\p{M}]+/gu, (w, at: number) => (at > 0 && PARTICLES.has(w) ? w : w[0].toUpperCase() + w.slice(1)))
}

/**
 * `place` with a village or vineyard joined to a base appellation moved to the site:
 * "Côtes-du-Rhône Villages Plan de Dieu" → "Côtes du Rhône Villages", "Plan de Dieu".
 * It splits only when the site is empty or already names that village.
 */
export function splitSite(place: { appellation: string; site: string }): { appellation: string; site: string } {
  const appellation = place.appellation.trim()
  const site = place.site.trim()
  const words = tokens(appellation)
  for (const base of BASES) {
    const baseWords = tokens(base).map((t) => t.word)
    if (words.length <= baseWords.length || baseWords.some((w, i) => words[i].word !== w)) continue
    const named = words.slice(baseWords.length).filter((t) => !NOT_PLACES.has(t.word))
    if (named.length === 0) break
    const rest = unshouted(appellation.slice(named[0].start, named[named.length - 1].end))
    if (site && phrase(site) !== phrase(rest)) break
    return { appellation: base, site: site || rest }
  }
  return { appellation, site }
}

/** Whether `name` already names `site`, ignoring case, accents and articles. */
export function namesSite(name: string, site: string): boolean {
  const named = phrase(site)
  return !named || ` ${phrase(name)} `.includes(` ${named} `)
}

/** `name` led by `site` unless it already names it: "Grande Réserve", "Plan de Dieu" → "Plan de Dieu Grande Réserve". */
export function nameWithSite(name: string, site: string): string {
  if (namesSite(name, site)) return name
  return [site.trim(), name.trim()].filter(Boolean).join(' ')
}

/** `name` without a leading `site`: "Plan de Dieu Grande Réserve", "Plan de Dieu" → "Grande Réserve". */
export function nameWithoutSite(name: string, site: string): string {
  const siteWords = tokens(site).map((t) => t.word)
  const words = tokens(name)
  if (siteWords.length === 0 || words.length <= siteWords.length || siteWords.some((w, i) => words[i].word !== w)) return name
  return name.slice(words[siteWords.length].start)
}
