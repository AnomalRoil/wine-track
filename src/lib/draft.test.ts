import { describe, expect, it } from 'vitest'
import { changedFields, duplicateOf, emptyDraft, identity, matchCandidate, matchRow, matchWine, nameKey, wineKey, type MatchCandidate, type MatchRow, type WineDraft } from './draft'
import { makeWine } from './testing'

describe('changedFields', () => {
  const opened: WineDraft = {
    ...emptyDraft(),
    name: 'Chablis',
    vintage: 2019,
    grapes: ['Chardonnay'],
    grapeShares: { Merlot: 60, 'Cabernet Franc': 40 },
    tags: ['gift', 'old'],
    lwin: '1066553',
  }

  it.each<[string, WineDraft, Partial<WineDraft>]>([
    ['nothing changed', { ...opened, grapes: ['Chardonnay'], tags: ['gift', 'old'] }, {}],
    ['reordered grapeShares keys', { ...opened, grapeShares: { 'Cabernet Franc': 40, Merlot: 60 } }, {}],
    ['changed grapeShares value', { ...opened, grapeShares: { Merlot: 65, 'Cabernet Franc': 35 } }, { grapeShares: { Merlot: 65, 'Cabernet Franc': 35 } }],
    ['a text field', { ...opened, name: 'Les Clos' }, { name: 'Les Clos' }],
    ['an added grape', { ...opened, grapes: ['Chardonnay', 'Aligoté'] }, { grapes: ['Chardonnay', 'Aligoté'] }],
    ['reordered tags', { ...opened, tags: ['old', 'gift'] }, { tags: ['old', 'gift'] }],
    ['an emptied array', { ...opened, tags: [] }, { tags: [] }],
    ['a cleared vintage', { ...opened, vintage: null }, { vintage: null }],
    ['a cleared code', { ...opened, lwin: null }, { lwin: null }],
  ])('%s', (_, draft, want) => {
    expect(changedFields(draft, opened)).toEqual(want)
  })
})

describe('identity, nameKey and wineKey', () => {
  it('folds Latin accents and whitespace without collapsing non-Latin scripts', () => {
    expect(identity('Château  Margaux')).toBe('chateau margaux')
    expect(identity('は')).not.toBe(identity('ば'))
  })

  it('builds consistent keys for matching and deduplication', () => {
    const a = { name: 'Château Margaux', producer: 'Margaux', vintage: 2015, sizeCl: 75 }
    const b = { name: 'chateau  margaux', producer: 'MARGAUX', vintage: 2015, sizeCl: 75 }
    expect(nameKey(a)).toBe(nameKey(b))
    expect(wineKey(a)).toBe(wineKey(b))
    expect(wineKey({ ...a, vintage: null })).not.toBe(wineKey(a))
  })
})

describe('matchRow, matchCandidate, matchWine and duplicateOf', () => {
  it('matches by LWIN code or normalized name with equal vintage and size', () => {
    const a = makeWine({ id: 'a', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, sizeCl: 75, lwin: '1066553' })
    const b = makeWine({ id: 'b', name: 'Château Margaux', producer: '', vintage: 2010, sizeCl: 75, lwin: null })
    const row: MatchRow = matchRow({ ...emptyDraft(), name: 'Other', vintage: 2019, sizeCl: 75, lwin: '1066553' })
    const candidates: (MatchCandidate & { id: string })[] = [a, b].map((w) => ({ ...matchCandidate(w), id: w.id }))
    expect(matchWine(row, candidates)?.id).toBe('a')
    expect(duplicateOf({ ...emptyDraft(), name: 'chateau margaux', vintage: 2010, sizeCl: 75 }, [a, b])?.id).toBe('b')
  })

  it('matches a name led by its site to the wine saved before the site led it', () => {
    const scan = { ...emptyDraft(), name: 'Plan de Dieu Grande Réserve', producer: 'Dom', appellation: 'Côtes du Rhône Villages', site: 'Plan de Dieu', vintage: 2022, sizeCl: 75 }
    const cases = [
      { name: 'village in the appellation', wine: { appellation: 'Côtes-du-Rhône Villages Plan de Dieu', site: '' }, match: true },
      { name: 'village in the site', wine: { appellation: 'Côtes du Rhône Villages', site: 'Plan de Dieu' }, match: true },
      { name: 'another village', wine: { appellation: 'Côtes du Rhône Villages', site: 'Cairanne' }, match: false },
      { name: 'no village', wine: { appellation: 'Côtes du Rhône', site: '' }, match: false },
      { name: 'another village in the appellation', wine: { appellation: 'Côtes du Rhône Villages Sablet', site: '' }, match: false },
    ]
    for (const c of cases) {
      const wine = makeWine({ id: 'w', name: 'Grande Réserve', producer: 'Dom', vintage: 2022, sizeCl: 75, ...c.wine })
      expect(Boolean(duplicateOf(scan, [wine])), c.name).toBe(c.match)
    }
  })

  it('matches a name not led by its village to one led by it', () => {
    const row = matchRow({ ...emptyDraft(), name: 'Grande Réserve', producer: 'Dom', appellation: 'Côtes du Rhône Villages Plan de Dieu', vintage: 2022 })
    const led = { ...matchCandidate({ ...emptyDraft(), name: 'Plan de Dieu Grande Réserve', producer: 'Dom', site: 'Plan de Dieu', vintage: 2022 }), id: 'a' }
    const unknown = { ...matchCandidate({ ...emptyDraft(), name: 'Grande Réserve', producer: 'Dom', vintage: 2022 }), id: 'b' }
    expect(matchWine(row, [led])?.id).toBe('a')
    expect(matchWine(row, [unknown])?.id).toBe('b')
  })
})
