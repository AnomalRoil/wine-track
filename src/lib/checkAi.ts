import { z } from 'zod'
import { ask, webSearchTool, type Auth, type Result } from './ai'
import { SEVERITIES, type Finding } from './audit'
import { DATA_ONLY, DETAILS_SEARCH, DetailsLookupSchema, detailsRules, wineTag } from './extract'
import { formatGrapes } from './grapes'
import { labelTextSection, type PhotoTexts } from './photoText'
import type { Locale, Model } from './settings.svelte'
import type { Wine } from './types'
import { draftOf } from './draft'

export const ISSUE_FIELDS = ['name', 'producer', 'vintage', 'grapes', 'region', 'appellation', 'site', 'designation', 'country', 'color', 'window', 'other'] as const
export type IssueField = (typeof ISSUE_FIELDS)[number]

const Issue = z.object({
  field: z.enum(ISSUE_FIELDS),
  problem: z.string(),
  proposed: z.string().nullable(),
  severity: z.enum(SEVERITIES),
})
export type Issue = z.infer<typeof Issue>

// A check never proposes a market value, so it does not ask for one.
const CheckAnswerSchema = DetailsLookupSchema.omit({ value: true }).extend({ issues: z.array(Issue) })
/** What Claude answers about one wine of a collection check: its details, as a lookup finds them, and the problems of its record. */
export type CheckAnswer = z.infer<typeof CheckAnswerSchema>

const LANGUAGES: Record<Locale, string> = { en: 'English', fr: 'French', de: 'German' }

/**
 * The instructions shared by every wine of a check, sent first so they are cached once for the run.
 * They depend only on the language of the problems.
 */
export function checkSystem(locale: Locale): string {
  return `You check the records of a wine collection for data problems. Each message gives one wine as the
user recorded it. Find what is wrong or missing in that record, and the right values for this exact wine.
${DATA_ONLY}
${detailsRules(null)}
- issues: each problem of the record as given: a wrong or implausible vintage, a name that repeats the
  producer, a misspelled producer, a region, appellation or site that does not match the wine, a wrong
  color, grapes that do not belong, a drinking window or peak that does not fit the wine. field: the field
  concerned, "window" for the drinking window and its peak, "other" when none fits. problem: one short sentence in
  ${LANGUAGES[locale]}. proposed: the value the field should hold, as stored (a year for vintage, the name
  without the producer), or null when you cannot establish it. severity: "high" when the record is clearly
  wrong, "medium" when it is likely wrong, "low" for a missing detail. Report only problems a source or the
  label text supports; an empty list when the record looks right. For a window problem, give the whole
  corrected window, peak years included, in aging.
- The other fields answer as a details lookup does: they are compared with the record, so give the values
  right for this wine, even when the record already holds them.`
}

/** Longest record field sent, as for lookups. */
const MAX_FIELD = 120

function clean(value: string | number | null): string {
  return String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_FIELD)
}

/** The question about one wine: its record, the text on its photos and what the local checks found. */
export function checkPrompt(wine: Wine, texts: PhotoTexts, findings: readonly Finding[]): string {
  const span = (from: number | null, until: number | null) => (from !== null || until !== null ? `${from ?? '?'}–${until ?? '?'}` : '')
  const drink = span(wine.drinkFrom, wine.drinkUntil)
  const peak = span(wine.peakFrom, wine.peakUntil)
  const record = [
    ['name', wine.name],
    ['producer', wine.producer],
    ['vintage', wine.vintage],
    ['grapes', formatGrapes(wine.grapes, wine.grapeShares, false)],
    ['region', wine.region],
    ['appellation', wine.appellation],
    ['site', wine.site],
    ['designation', wine.designation],
    ['country', wine.country],
    ['color', wine.color === 'other' ? '' : wine.color],
    ['window', drink],
    ['peak', peak],
  ] as const
  const flagged = findings.map((f) => `- ${f.field}: ${f.reason}`).join('\n')
  return `Check this wine, in a ${wine.sizeCl} cl bottle.
<wine>${wineTag(draftOf(wine))}</wine>
<record>
${record.map(([field, value]) => `${field}: ${clean(value)}`).join('\n')}
</record>${labelTextSection(texts)}${flagged ? `\nThe app's own checks flagged:\n${flagged}` : ''}`
}

/** A lookup of every detail, more thorough than the one the wine form runs. */
export const CHECK_SEARCH = { ...DETAILS_SEARCH, effort: 'high', maxTokens: 16_000, timeoutMs: 240_000 } as const

/** Asks Claude to check one wine of the collection, with web search. */
export function checkWine(
  auth: Auth,
  model: Model,
  wine: Wine,
  options: { locale: Locale; texts: PhotoTexts; findings: readonly Finding[]; signal?: AbortSignal },
): Promise<Result<CheckAnswer>> {
  return ask({
    task: 'check',
    auth,
    model,
    system: checkSystem(options.locale),
    content: checkPrompt(wine, options.texts, options.findings),
    schema: CheckAnswerSchema,
    maxTokens: CHECK_SEARCH.maxTokens,
    timeoutMs: CHECK_SEARCH.timeoutMs,
    tools: [webSearchTool(model, CHECK_SEARCH.maxUses)],
    effort: CHECK_SEARCH.effort,
    signal: options.signal,
  })
}
