import { describe, expect, it } from 'vitest'
import { avgRating, designationSuggestions, distinctGrapes, distinctTags, emptyFilter, filterOptions, filterWines, isFilterActive, regionTree, shownNames, shownRegions, sortWines, type FilterContext, type FilterOptions, type WineFilter } from './filters'
import { computeStock } from './stock'
import { makeMovement, makeWine as wine } from './testing'
import type { Tasting } from './types'

function ctx(tastings: Tasting[] = []): FilterContext {
  const movements = [
    makeMovement({ id: 'm1', wineId: 'w2', quantity: 2, cellarId: 'main', unitPrice: 40 }),
    makeMovement({ id: 'm2', wineId: 'w1', quantity: 1, cellarId: 'other', unitPrice: 20 }),
    makeMovement({ id: 'm3', wineId: 'w1', kind: 'consume', quantity: 1, cellarId: 'other' }),
  ]
  return { tastings, stock: computeStock(movements), buyPrices: new Map([['w1', 20], ['w2', 40]]), year: 2026 }
}

function tasting(overrides: Partial<Tasting>): Tasting {
  return { id: 't1', wineId: 'w1', date: '2026-01-01', rating: 3, notes: '', ...overrides }
}

const chablis = wine({ id: 'w1', name: 'Chablis', producer: 'Dauvissat', vintage: 2020, grapes: ['Chardonnay'], color: 'white', region: 'Burgundy', appellation: 'Chablis Grand Cru', site: 'Les Clos', designation: 'AOC', country: 'France', tags: ['Fish'], createdAt: 1, drinkFrom: 2021, drinkUntil: 2025 })
const margaux = wine({ id: 'w2', name: 'Château Margaux', producer: 'Margaux', vintage: 2015, grapes: ['Cabernet Sauvignon', 'Merlot'], color: 'red', region: 'Bordeaux', appellation: 'Margaux', designation: 'AOP', country: 'France', value: 500, createdAt: 2, drinkFrom: 2022, peakFrom: 2026, peakUntil: 2040 })
const champagne = wine({ id: 'w3', name: 'Brut Réserve', producer: 'Billecart', vintage: null, grapes: ['chardonnay', 'Pinot Noir'], color: 'sparkling', country: 'France', tags: ['fish', 'Party'], wished: true, value: 45, createdAt: 3 })
const wines = [chablis, margaux, champagne]

describe('filterWines', () => {
  it('returns everything on the empty filter', () => {
    expect(filterWines(wines, ctx(), emptyFilter())).toEqual(wines)
  })

  const cases: { name: string; patch: Partial<ReturnType<typeof emptyFilter>>; want: string[] }[] = [
    { name: 'search by producer', patch: { search: 'dauvissat' }, want: ['w1'] },
    { name: 'search by grape', patch: { search: 'pinot' }, want: ['w3'] },
    { name: 'search by vintage', patch: { search: '2015' }, want: ['w2'] },
    { name: 'search without accents', patch: { search: 'chateau' }, want: ['w2'] },
    { name: 'search with accents', patch: { search: 'CHÂBLIS' }, want: ['w1'] },
    { name: 'search across accents', patch: { search: 'brut reserve' }, want: ['w3'] },
    { name: 'color', patch: { colors: ['white', 'sparkling'] }, want: ['w1', 'w3'] },
    { name: 'vintage range excludes non-vintage', patch: { vintageMin: 2000, vintageMax: 2016 }, want: ['w2'] },
    { name: 'grape is case-insensitive', patch: { grape: 'Chardonnay' }, want: ['w1', 'w3'] },
    { name: 'owned only ignores emptied stock', patch: { ownedOnly: true }, want: ['w2'] },
    { name: 'wished only', patch: { wishedOnly: true }, want: ['w3'] },
    { name: 'cellar', patch: { cellarId: 'main' }, want: ['w2'] },
    { name: 'emptied cellar', patch: { cellarId: 'other' }, want: [] },
    { name: 'tag is case-insensitive', patch: { tag: 'FISH' }, want: ['w1', 'w3'] },
    { name: 'search by tag', patch: { search: 'party' }, want: ['w3'] },
    { name: 'search by appellation', patch: { search: 'grand cru' }, want: ['w1'] },
    { name: 'search by region', patch: { search: 'burgundy' }, want: ['w1'] },
    { name: 'search by site', patch: { search: 'les clos' }, want: ['w1'] },
    { name: 'search by designation', patch: { search: 'aop' }, want: ['w2'] },
    { name: 'region', patch: { region: 'Bordeaux' }, want: ['w2'] },
    { name: 'appellation is case-insensitive', patch: { region: 'margaux' }, want: ['w2'] },
    { name: 'region excludes wines without one', patch: { region: 'Champagne' }, want: [] },
    { name: 'phase', patch: { phases: ['peak'] }, want: ['w2'] },
    { name: 'phases exclude unknown windows', patch: { phases: ['decline', 'peak'] }, want: ['w1', 'w2'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = filterWines(wines, ctx(), { ...emptyFilter(), ...c.patch }).map((w) => w.id)
      expect(got).toEqual(c.want)
    })
  }

  it('min rating uses the average and excludes unrated wines', () => {
    const tastings = [
      tasting({ id: 't1', wineId: 'w1', rating: 5 }),
      tasting({ id: 't2', wineId: 'w1', rating: 4 }),
      tasting({ id: 't3', wineId: 'w2', rating: 2 }),
    ]
    const got = filterWines(wines, ctx(tastings), { ...emptyFilter(), minRating: 4 }).map((w) => w.id)
    expect(got).toEqual(['w1'])
  })
})

describe('filterWines with tasted-only wines', () => {
  const four = [
    wine({ id: 'stocked', name: 'Stocked' }),
    wine({ id: 'emptied', name: 'Emptied' }),
    wine({ id: 'tasted', name: 'Tasted' }),
    wine({ id: 'listed', name: 'Listed' }),
  ]
  const fourCtx: FilterContext = {
    tastings: [tasting({ id: 't1', wineId: 'tasted', rating: 4.5 })],
    stock: computeStock([
      makeMovement({ id: 'm1', wineId: 'stocked', cellarId: 'main' }),
      makeMovement({ id: 'm2', wineId: 'emptied', cellarId: 'main' }),
      makeMovement({ id: 'm3', wineId: 'emptied', kind: 'consume', cellarId: 'main' }),
    ]),
    buyPrices: new Map(),
    year: 2026,
  }
  const cases: { name: string; patch: Partial<ReturnType<typeof emptyFilter>>; want: string[] }[] = [
    { name: 'default', patch: {}, want: ['stocked', 'emptied', 'tasted', 'listed'] },
    { name: 'tasted only', patch: { tastedOnly: true }, want: ['tasted'] },
    { name: 'owned hides tasted', patch: { ownedOnly: true }, want: ['stocked'] },
    { name: 'cellar hides tasted', patch: { cellarId: 'main' }, want: ['stocked'] },
    { name: 'rating keeps tasted', patch: { minRating: 4 }, want: ['tasted'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = filterWines(four, fourCtx, { ...emptyFilter(), ...c.patch }).map((w) => w.id)
      expect(got).toEqual(c.want)
    })
  }

  it('counts tasted only as active', () => {
    expect(isFilterActive({ ...emptyFilter(), tastedOnly: true })).toBe(true)
  })
})

describe('sortWines', () => {
  it('recent puts newest first', () => {
    expect(sortWines(wines, ctx(), 'recent').map((w) => w.id)).toEqual(['w3', 'w2', 'w1'])
  })
  it('vintage puts non-vintage last', () => {
    expect(sortWines(wines, ctx(), 'vintage').map((w) => w.id)).toEqual(['w1', 'w2', 'w3'])
  })
  it('rating puts unrated last', () => {
    const tastings = [tasting({ id: 't1', wineId: 'w2', rating: 4 })]
    expect(sortWines(wines, ctx(tastings), 'rating')[0].id).toBe('w2')
  })
  it('value puts unvalued last', () => {
    expect(sortWines(wines, ctx(), 'value').map((w) => w.id)).toEqual(['w2', 'w3', 'w1'])
  })
  it('urgency puts declining first and unknown windows last', () => {
    expect(sortWines([champagne, margaux, chablis], ctx(), 'urgency').map((w) => w.id)).toEqual(['w1', 'w2', 'w3'])
  })
  it('urgency orders a phase by last drinking year', () => {
    const late = wine({ id: 'late', drinkUntil: 2030 })
    const early = wine({ id: 'early', drinkUntil: 2027 })
    expect(sortWines([late, early], ctx(), 'urgency').map((w) => w.id)).toEqual(['early', 'late'])
  })
  it('buyPrice puts unpriced last', () => {
    expect(sortWines(wines, ctx(), 'buyPrice').map((w) => w.id)).toEqual(['w2', 'w1', 'w3'])
  })
  it('name falls back to producer when a wine has no name', () => {
    const list = [
      wine({ id: 'z', name: 'Zinfandel', producer: 'Alpha' }),
      wine({ id: 'm', name: '', producer: 'Domaine Moreau' }),
      wine({ id: 'a', name: 'Aligoté', producer: 'Zeta' }),
    ]
    expect(sortWines(list, ctx(), 'name').map((w) => w.id)).toEqual(['a', 'm', 'z'])
  })
})

describe('avgRating', () => {
  it('averages ratings', () => {
    expect(avgRating([tasting({ rating: 4 }), tasting({ id: 't2', rating: 3 })])).toBe(3.5)
  })
  it('returns null with no tastings', () => {
    expect(avgRating([])).toBeNull()
  })
})

describe('distinctGrapes', () => {
  it('dedupes case- and accent-insensitively and sorts', () => {
    expect(distinctGrapes(wines)).toEqual(['Cabernet Sauvignon', 'Chardonnay', 'Merlot', 'Pinot Noir'])
    const accented = [wine({ id: 'a', grapes: ['Aligoté'] }), wine({ id: 'b', grapes: ['aligote'] })]
    expect(distinctGrapes(accented)).toEqual(['Aligoté'])
    expect(filterWines(accented, ctx(), { ...emptyFilter(), grape: 'Aligote' }).map((w) => w.id)).toEqual(['a', 'b'])
  })
})

describe('distinctTags', () => {
  it('dedupes case-insensitively and sorts', () => {
    expect(distinctTags(wines)).toEqual(['Fish', 'Party'])
  })
})

describe('regionTree', () => {
  const cases: { name: string; wines: { region: string; appellation: string }[]; want: ReturnType<typeof regionTree> }[] = [
    { name: 'empty', wines: [], want: [] },
    { name: 'no place', wines: [{ region: '', appellation: '' }], want: [] },
    {
      name: 'appellations under their region, sorted',
      wines: [
        { region: 'Bordeaux', appellation: 'Pauillac' },
        { region: 'Burgundy', appellation: '' },
        { region: 'bordeaux ', appellation: 'margaux' },
        { region: 'Bordeaux', appellation: 'Margaux' },
      ],
      want: [
        { name: 'Bordeaux', appellations: ['margaux', 'Pauillac'] },
        { name: 'Burgundy', appellations: [] },
      ],
    },
    { name: 'appellation without a region stands alone', wines: [{ region: '', appellation: 'Cornas' }], want: [{ name: 'Cornas', appellations: [] }] },
    {
      name: 'region listed as an appellation elsewhere appears once',
      wines: [
        { region: 'Chablis', appellation: '' },
        { region: 'Burgundy', appellation: 'chablis' },
      ],
      want: [{ name: 'Burgundy', appellations: ['chablis'] }],
    },
    { name: 'appellation repeating its region', wines: [{ region: 'Champagne', appellation: 'champagne' }], want: [{ name: 'Champagne', appellations: [] }] },
    {
      name: 'merges regions and appellations across accents',
      wines: [
        { region: 'Côtes du Rhône', appellation: 'Châteauneuf-du-Pape' },
        { region: 'Cotes du Rhone', appellation: 'Chateauneuf-du-Pape' },
      ],
      want: [{ name: 'Côtes du Rhône', appellations: ['Châteauneuf-du-Pape'] }],
    },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(regionTree(c.wines.map((w, i) => wine({ id: `w${i}`, ...w })))).toEqual(c.want)
    })
  }
})

describe('designationSuggestions', () => {
  it('adds the collection designations to the common ones, each spelled once', () => {
    const got = designationSuggestions([wine({ designation: 'aoc' }), wine({ designation: 'Vin de Savoie' }), wine({ designation: ' ' })])
    expect(got).toContain('Vin de Savoie')
    expect(got.filter((d) => d.toLowerCase() === 'aoc')).toEqual(['AOC'])
    expect(got).not.toContain('')
  })

  it('adds the designations LWIN knows', () => {
    expect(designationSuggestions([], ['Vino de Pago', 'DOCG'])).toEqual(expect.arrayContaining(['Vino de Pago', 'DOCG']))
  })
})

describe('filterOptions', () => {
  const stocked = wine({ id: 'stocked', color: 'red', grapes: ['Syrah'], region: 'Rhône', appellation: 'Cornas', tags: ['Gift'], vintage: 2018, drinkFrom: 2020, drinkUntil: 2030 })
  const tasted = wine({ id: 'tasted', color: 'white', vintage: null, wished: true })
  const stock = computeStock([makeMovement({ id: 'm1', wineId: 'stocked', cellarId: 'main' })])
  const base: FilterContext = { tastings: [tasting({ wineId: 'tasted', rating: 3.7 })], stock, buyPrices: new Map(), year: 2026 }
  const none: FilterContext = { ...base, tastings: [], stock: computeStock([]) }

  const cases: { name: string; wines: typeof wines; ctx: FilterContext; patch?: Partial<WineFilter>; want: Partial<FilterOptions> }[] = [
    {
      name: 'every option of the wines',
      wines: [stocked, tasted],
      ctx: base,
      want: {
        owned: true,
        tasted: true,
        wished: true,
        colors: new Set(['red', 'white']),
        phases: new Set(['maturity']),
        grapes: new Set(['syrah']),
        regions: new Set(['rhone', 'cornas']),
        tags: new Set(['gift']),
        cellars: new Set(['main']),
        vintage: true,
        maxRating: 3.5,
      },
    },
    { name: 'no tasted-only wine hides Tasted only', wines: [stocked], ctx: base, want: { tasted: false, owned: true, maxRating: 0 } },
    { name: 'no owned wine hides Owned only and cellars', wines: [tasted], ctx: base, want: { owned: false, cellars: new Set(), vintage: false, phases: new Set() } },
    {
      name: 'selected options with no match stay',
      wines: [tasted],
      ctx: none,
      patch: { ownedOnly: true, colors: ['rose'], phases: ['peak'], grape: 'Gamay', region: 'Jura', tag: 'Old', cellarId: 'gone', vintageMin: 2000, minRating: 4 },
      want: {
        owned: true,
        tasted: false,
        colors: new Set(['rose']),
        phases: new Set(['peak']),
        grapes: new Set(['gamay']),
        regions: new Set(['jura']),
        tags: new Set(['old']),
        cellars: new Set(['gone']),
        vintage: true,
        maxRating: 4,
      },
    },
    {
      name: 'cellar view: only the placed wines count',
      wines: [stocked],
      ctx: base,
      want: { tasted: false, wished: false, colors: new Set(['red']), grapes: new Set(['syrah']), maxRating: 0 },
    },
    {
      name: 'a color keeps the other colors and narrows the rest',
      wines: [stocked, tasted],
      ctx: base,
      patch: { colors: ['red'] },
      want: { owned: true, tasted: false, wished: false, colors: new Set(['red', 'white']), maxRating: 0 },
    },
    {
      name: 'Owned only keeps Tasted only and narrows the rest',
      wines: [stocked, tasted],
      ctx: base,
      patch: { ownedOnly: true },
      want: { owned: true, tasted: true, wished: false, colors: new Set(['red']), maxRating: 0 },
    },
    {
      name: 'a wine failing two filters offers nothing',
      wines: [stocked, tasted],
      ctx: base,
      patch: { colors: ['rose'], ownedOnly: true },
      want: { tasted: false, wished: false, colors: new Set(['rose', 'red']), grapes: new Set(), tags: new Set() },
    },
    { name: 'search narrows every option', wines: [stocked, tasted], ctx: base, patch: { search: 'zzz' }, want: { owned: false, tasted: false, colors: new Set(), maxRating: 0 } },
    { name: 'no wines', wines: [], ctx: base, want: { owned: false, tasted: false, wished: false, colors: new Set(), vintage: false, maxRating: 0 } },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = filterOptions(c.wines, c.ctx, { ...emptyFilter(), ...c.patch })
      expect(got).toMatchObject(c.want)
    })
  }

  it('ignores emptied stock', () => {
    const emptied = computeStock([
      makeMovement({ id: 'm1', wineId: 'stocked', cellarId: 'main' }),
      makeMovement({ id: 'm2', wineId: 'stocked', kind: 'consume', cellarId: 'main' }),
    ])
    const got = filterOptions([stocked], { ...base, stock: emptied }, emptyFilter())
    expect([got.owned, got.cellars.size]).toEqual([false, 0])
  })
})

describe('shownNames', () => {
  const cases: { name: string; selected: string | null; want: string[] }[] = [
    { name: 'available names only', selected: null, want: ['Syrah'] },
    { name: 'selected listed name keeps its spelling', selected: 'syrah', want: ['Syrah'] },
    { name: 'selected unlisted name is appended', selected: 'Gamay', want: ['Syrah', 'Gamay'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(shownNames(['Merlot', 'Syrah'], new Set(['syrah']), c.selected)).toEqual(c.want)
    })
  }
})

describe('shownRegions', () => {
  const tree = [
    { name: 'Loire', appellations: [] },
    { name: 'Rhône', appellations: ['Cornas', 'Hermitage'] },
  ]
  const cases: { name: string; available: string[]; selected: string | null; want: { name: string; appellations: string[] }[] }[] = [
    { name: 'available appellation keeps its region', available: ['cornas'], selected: null, want: [{ name: 'Rhône', appellations: ['Cornas'] }] },
    { name: 'selected appellation is not duplicated', available: ['hermitage'], selected: 'Hermitage', want: [{ name: 'Rhône', appellations: ['Hermitage'] }] },
    { name: 'selected unlisted region is appended', available: ['loire'], selected: 'Jura', want: [{ name: 'Loire', appellations: [] }, { name: 'Jura', appellations: [] }] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(shownRegions(tree, new Set(c.available), c.selected)).toEqual(c.want)
    })
  }
})
