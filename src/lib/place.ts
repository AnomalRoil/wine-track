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

/** Words that follow a base appellation without naming a place: "Mâcon Rouge". */
const NOT_PLACES = new Set(['villages', 'superieur', 'rouge', 'blanc', 'rose'])

/** The words of `s`, folded, with where each ends: "Mâcon-Lugny" → macon (5), lugny (11). */
function tokens(s: string): { word: string; end: number }[] {
  return [...s.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ word: identity(m[0]), end: m.index + m[0].length }))
}

function phrase(s: string): string {
  return tokens(s)
    .map((t) => t.word)
    .join(' ')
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
    const rest = appellation.slice(words[baseWords.length - 1].end).replace(/^[^\p{L}\p{M}\p{N}]+/u, '')
    if (words.slice(baseWords.length).every((t) => NOT_PLACES.has(t.word))) break
    if (site && phrase(site) !== phrase(rest)) break
    return { appellation: base, site: site || rest }
  }
  return { appellation, site }
}

/** `name` led by `site` unless it already names it: "Grande Réserve", "Plan de Dieu" → "Plan de Dieu Grande Réserve". */
export function nameWithSite(name: string, site: string): string {
  const named = phrase(site)
  if (!named || ` ${phrase(name)} `.includes(` ${named} `)) return name
  return [site.trim(), name.trim()].filter(Boolean).join(' ')
}
