import type { Finding } from './audit'
import { CHECK_SEARCH, checkPrompt } from './checkAi'
import { MAX_PHOTO_TEXT } from './photoText'
import type { Model } from './settings.svelte'
import type { Wine } from './types'

/** US dollars per million tokens, from Anthropic's price list for the models the app offers. */
export const PRICES: Record<Model, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
}
/** US dollars per web search. */
export const SEARCH_PRICE = 10 / 1000

/** A rough count for mixed-language prompts; real counts vary by text. */
const CHARS_PER_TOKEN = 3.5
/** What one search adds to the input once its results are read, filtered or not. */
const SEARCH_TOKENS = { low: 2_000, high: 10_000 }
const SEARCHES = { low: 1, high: CHECK_SEARCH.maxUses }
/** Thinking and answer at high effort; the high end stays under the output cap. */
const OUTPUT_TOKENS = { low: 1_500, high: 8_000 }
/** Text a photo's label usually holds, and the most it can hold. */
const PHOTO_CHARS = { low: 300, high: MAX_PHOTO_TEXT }
const MAX_PROMPT_PHOTO_CHARS = 6_000

export interface CostRange {
  low: number
  high: number
}

/** The size of the question about `wine`, in characters, with few or long photo texts. */
export function promptChars(wine: Wine, findings: readonly Finding[]): CostRange {
  const base = checkPrompt(wine, [], findings).length
  const photos = wine.photoIds.length
  return { low: base + photos * PHOTO_CHARS.low, high: base + Math.min(MAX_PROMPT_PHOTO_CHARS, photos * PHOTO_CHARS.high) }
}

/**
 * The cost range in US dollars of checking wines whose questions measure `prompts` characters,
 * with shared instructions of `systemChars`. The low end has one search per wine and every wine but
 * the first reading the instructions from the cache; the high end uses every search and no cache.
 */
export function estimateCost(model: Model, systemChars: number, prompts: readonly CostRange[]): CostRange {
  if (prompts.length === 0) return { low: 0, high: 0 }
  const price = PRICES[model]
  const system = systemChars / CHARS_PER_TOKEN
  const perWine = (chars: number, end: 'low' | 'high') =>
    ((chars / CHARS_PER_TOKEN + SEARCHES[end] * SEARCH_TOKENS[end]) * price.input + OUTPUT_TOKENS[end] * price.output) / 1e6 + SEARCHES[end] * SEARCH_PRICE
  const low =
    prompts.reduce((sum, p) => sum + perWine(p.low, 'low'), 0) + (system * price.cacheWrite + system * (prompts.length - 1) * price.cacheRead) / 1e6
  const high = prompts.reduce((sum, p) => sum + perWine(p.high, 'high'), 0) + (system * prompts.length * price.input) / 1e6
  return { low, high }
}
