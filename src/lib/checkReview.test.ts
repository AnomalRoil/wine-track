import { describe, expect, it } from 'vitest'
import { NO_AGING } from './aging'
import { auditWine } from './audit'
import type { CheckAnswer } from './checkAi'
import { wineHash, type WineCheck } from './checkRun'
import { applyReview, dismiss, reviewWine, rowKey } from './checkReview'
import type { ReviewRow } from './details'
import { makeWine } from './testing'
import type { Wine } from './types'

/** Claude's answer agreeing with `wine` on every detail, with `issues`. */
function answerFor(wine: Wine, issues: CheckAnswer['issues'] = [], patch: Partial<CheckAnswer> = {}): CheckAnswer {
  return {
    grapes: { grapes: [], confidence: 'unknown', sourceUrl: null },
    region: wine.region || null,
    appellation: wine.appellation || null,
    site: wine.site || null,
    designation: wine.designation || null,
    country: wine.country || null,
    color: wine.color === 'other' ? 'unknown' : wine.color,
    aging: { ...NO_AGING, source: 'none', sourceUrl: null },
    issues,
    ...patch,
  }
}

const hash = (wine: Wine) => wineHash(wine, [])
const checked = (wine: Wine, answer: CheckAnswer): WineCheck => ({ hash: hash(wine), checkedAt: 1, answer })
const findings = (wine: Wine) => auditWine(wine, { wines: [wine], year: 2026 })

describe('reviewWine', () => {
  const wine = makeWine({ name: 'Guigal La Landonne', producer: 'Guigal', appellation: 'Côte-Rôtie', region: 'Rhône', country: 'France' })

  it('turns local fixes into rows and the rest into notes', () => {
    const w = { ...wine, color: 'other' as const }
    const got = reviewWine(w, hash(w), findings(w), undefined, undefined)
    expect(got.rows).toEqual([{ kind: 'fix', field: 'name', value: 'La Landonne', source: 'check', accepted: false }])
    expect(got.reasons).toMatchObject([{ source: 'check', finding: { reason: 'producer-in-name' } }])
    expect(got.notes).toMatchObject([{ source: 'check', severity: 'low', finding: { reason: 'color-missing' } }])
    expect(got).toMatchObject({ severity: 'medium', stale: false })
  })

  it('adds what Claude proposes, without the market value an earlier answer held', () => {
    const answer = {
      ...answerFor(wine, [{ field: 'vintage', problem: 'Wrong year', proposed: '2019', severity: 'high' }], { region: 'Northern Rhône' }),
      value: { perBottle: 99, currency: 'EUR', confidence: 'listed-price', sourceUrl: null },
    } as CheckAnswer
    const got = reviewWine(wine, hash(wine), findings(wine), checked(wine, answer), undefined)
    expect(got.rows.map(rowKey)).toEqual(['fix:name:"La Landonne"', 'fix:vintage:2019', 'field:region:"Northern Rhône"'])
    expect(got.reasons.map((n) => n.key)).toEqual(['check:producer-in-name', 'claude:vintage:Wrong year'])
    expect(got.severity).toBe('high')
  })

  it('lets Claude win over a local fix of the same field', () => {
    const answer = answerFor(wine, [{ field: 'name', problem: 'Repeats the producer', proposed: 'Côte-Rôtie La Landonne', severity: 'medium' }])
    const got = reviewWine(wine, hash(wine), findings(wine), checked(wine, answer), undefined)
    expect(got.rows).toEqual([{ kind: 'fix', field: 'name', value: 'Côte-Rôtie La Landonne', source: 'claude', accepted: false }])
  })

  it('keeps an issue with no proposal as a note, and ignores a vintage that is no year', () => {
    const answer = answerFor(wine, [
      { field: 'vintage', problem: 'Unsure', proposed: 'NV?', severity: 'low' },
      { field: 'other', problem: 'Label suggests a magnum', proposed: null, severity: 'medium' },
    ])
    const named = { ...wine, name: 'La Landonne' }
    const got = reviewWine(named, hash(named), [], checked(named, answer), undefined)
    expect(got.rows).toEqual([])
    expect(got.notes.map((n) => n.source === 'claude' && n.issue.problem)).toEqual(['Unsure', 'Label suggests a magnum'])
  })

  it('offers the window only when a problem is reported with it', () => {
    const aging = { ...NO_AGING, drinkFrom: 2025, drinkUntil: 2040, source: 'critic' as const, sourceUrl: null }
    const clean = { ...wine, name: 'La Landonne' }
    const quiet = reviewWine(clean, hash(clean), [], checked(clean, answerFor(clean, [], { aging })), undefined)
    expect(quiet.rows).toEqual([])
    const flagged = answerFor(clean, [{ field: 'window', problem: 'Too short', proposed: null, severity: 'medium' }], { aging })
    const got = reviewWine(clean, hash(clean), [], checked(clean, flagged), undefined)
    expect(got.rows.map((r) => r.kind)).toEqual(['aging'])
    expect(got.notes).toEqual([])
  })

  it('proposes corrected peak years with the whole window, and applies them as a unit', () => {
    const source = { kind: 'producer' as const, url: null }
    const recorded = { ...wine, name: 'La Landonne', drinkFrom: 2025, peakFrom: 2026, peakUntil: 2028, drinkUntil: 2045, windowSource: source }
    const aging = { ...NO_AGING, drinkFrom: 2025, peakFrom: 2032, peakUntil: 2040, drinkUntil: 2045, source: 'producer' as const, sourceUrl: null }
    const answer = answerFor(recorded, [{ field: 'window', problem: 'Peak too early', proposed: null, severity: 'medium' }], { aging })
    const got = reviewWine(recorded, hash(recorded), [], checked(recorded, answer), undefined)
    expect(got.rows).toMatchObject([{ kind: 'aging', found: { peakFrom: 2032, peakUntil: 2040 }, accepted: false }])
    expect(applyReview(recorded, [{ ...got.rows[0], accepted: true }])).toEqual({
      drinkFrom: 2025,
      peakFrom: 2032,
      peakUntil: 2040,
      drinkUntil: 2045,
      windowSource: source,
    })
  })

  it('drops an issue whose proposal the record now holds', () => {
    const answer = answerFor(wine, [{ field: 'vintage', problem: 'Wrong year', proposed: '2018', severity: 'high' }])
    const fixed = { ...wine, name: 'La Landonne', vintage: 2018 }
    expect(reviewWine(fixed, hash(fixed), [], checked(fixed, answer), undefined)).toMatchObject({ rows: [], notes: [], severity: null })
  })

  it('leaves out an answer for an earlier state of the wine', () => {
    const answer = answerFor(wine, [{ field: 'other', problem: 'x', proposed: null, severity: 'high' }])
    const got = reviewWine({ ...wine, vintage: 2018 }, hash({ ...wine, vintage: 2018 }), [], checked(wine, answer), undefined)
    expect(got).toEqual({ rows: [], reasons: [], notes: [], severity: null, stale: true })
  })

  it('hides what was dismissed for this state only', () => {
    const first = reviewWine(wine, hash(wine), findings(wine), undefined, undefined)
    const dismissed = dismiss(undefined, hash(wine), first.rows.map(rowKey))
    expect(reviewWine(wine, hash(wine), findings(wine), undefined, dismissed)).toMatchObject({ rows: [], severity: null })
    const edited = { ...wine, region: 'Northern Rhône' }
    expect(reviewWine(edited, hash(edited), findings(edited), undefined, dismissed).rows).toHaveLength(1)
  })
})

describe('rowKey', () => {
  const grapes = (grapeShares: Record<string, number>): ReviewRow => ({
    kind: 'field',
    suggestion: { field: 'grapes', value: ['Syrah', 'Viognier'], grapeShares, source: 'claude', status: 'pending', edited: false },
    accepted: false,
  })
  const aging = (drinkUntil: number): ReviewRow => ({ kind: 'aging', found: { ...NO_AGING, drinkFrom: 2025, drinkUntil }, accepted: false })

  it('tells apart proposals that differ in grape shares or window', () => {
    expect(rowKey(grapes({ Syrah: 95, Viognier: 5 }))).not.toBe(rowKey(grapes({ Syrah: 80, Viognier: 20 })))
    expect(rowKey(aging(2040))).not.toBe(rowKey(aging(2045)))
    expect(rowKey(aging(2040))).toBe(rowKey(aging(2040)))
  })
})

describe('applyReview', () => {
  const wine = makeWine({ name: 'Guigal La Landonne', producer: 'Guigal', region: 'Rhône', value: 50 })
  const rows: ReviewRow[] = [
    { kind: 'fix', field: 'name', value: 'La Landonne', source: 'check', accepted: true },
    { kind: 'field', suggestion: { field: 'region', value: 'Northern Rhône', source: 'claude', status: 'pending', edited: false }, accepted: false },
    { kind: 'aging', found: { ...NO_AGING, drinkFrom: 2025, drinkUntil: 2040, windowSource: { kind: 'critic', url: null } }, accepted: true },
  ]

  it('changes only the accepted fields', () => {
    expect(applyReview(wine, rows)).toEqual({
      name: 'La Landonne',
      drinkFrom: 2025,
      peakFrom: null,
      peakUntil: null,
      drinkUntil: 2040,
      windowSource: { kind: 'critic', url: null },
    })
  })

  it('leads the corrected name with a site that fills an empty one', () => {
    const plain = makeWine({ name: 'Guigal Grande Réserve', producer: 'Guigal', appellation: 'Côtes du Rhône Villages Plan de Dieu' })
    const accepted: ReviewRow[] = [
      { kind: 'fix', field: 'name', value: 'Grande Réserve', source: 'check', accepted: true },
      { kind: 'field', suggestion: { field: 'site', value: 'Plan de Dieu', source: 'check', status: 'pending', edited: false }, accepted: true },
    ]
    expect(applyReview(plain, accepted)).toMatchObject({ name: 'Plan de Dieu Grande Réserve', site: 'Plan de Dieu' })
  })

  it('changes nothing when every row is rejected', () => {
    expect(applyReview(wine, rows.map((r) => ({ ...r, accepted: false })))).toEqual({})
  })
})
