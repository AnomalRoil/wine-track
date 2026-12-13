import { describe, expect, it } from 'vitest'
import { legacyLayout, migrateRacksV2, migrateWinesV1, normalizeData, normalizeWine, type RackV2 } from './migrate'
import { place, rowOffset } from './racks'
import { emptySheet } from './tasting'
import { makeMovement, makeTasting, makeWine } from './testing'

describe('normalizeWine grape shares', () => {
  const blend = ['Merlot', 'Cabernet Franc']
  const cases: { name: string; stored: Record<string, number> | undefined; want: Record<string, number> }[] = [
    { name: 'a wine stored before shares existed', stored: undefined, want: {} },
    { name: 'valid shares', stored: { Merlot: 60, 'Cabernet Franc': 40 }, want: { Merlot: 60, 'Cabernet Franc': 40 } },
    { name: 'a share of a grape no longer listed', stored: { Merlot: 60, Syrah: 40 }, want: { Merlot: 60 } },
    { name: 'out-of-range shares', stored: { Merlot: 0, 'Cabernet Franc': 140 }, want: {} },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const { grapeShares, ...older } = makeWine({ grapes: blend })
      expect(normalizeWine(c.stored === undefined ? older : { ...older, grapeShares: c.stored }).grapeShares).toEqual(c.want)
    })
  }
})

describe('normalizeWine', () => {
  const { appellation, site, designation, lwin, ...stored } = makeWine({ region: 'Bordeaux' })
  const cases = [
    { name: 'stored before appellations gets none', wine: stored, want: { appellation: '', site: '', designation: '', region: 'Bordeaux', lwin: null } },
    { name: 'keeps a site and designation', wine: { ...stored, site: 'Les Perrières', designation: 'AOC' }, want: { site: 'Les Perrières', designation: 'AOC' } },
    { name: 'keeps an appellation', wine: { ...stored, appellation: 'Pauillac', lwin }, want: { appellation: 'Pauillac', region: 'Bordeaux' } },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(normalizeWine(c.wine)).toMatchObject(c.want)
    })
  }
  void [appellation, site, designation]
})

it('gives version 1 wines no appellation', () => {
  const { wines } = migrateWinesV1([
    { id: 'w1', name: 'Chablis', producer: 'Dauvissat', vintage: 2020, grapes: [], region: 'Chablis', country: 'France', color: 'white', photoId: null, bottlesOwned: 0, drinkBy: null, tasteAgainOn: null, createdAt: 0 },
  ])
  expect(wines[0]).toMatchObject({ region: 'Chablis', appellation: '' })
})

describe('normalizeWine window source', () => {
  it('gives a wine stored before window sources existed no source', () => {
    const { windowSource, ...older } = makeWine({ drinkFrom: 2025 })
    expect(normalizeWine(older)).toEqual({ ...older, windowSource: null })
  })

  it('keeps a stored source', () => {
    const wine = makeWine({ drinkFrom: 2025, windowSource: { kind: 'critic', url: 'https://critic.example' } })
    expect(normalizeWine(wine)).toEqual(wine)
  })
})

describe('normalizeWine photos', () => {
  const { photoIds: _, ...unlisted } = makeWine()
  const cases = [
    { name: 'lists the single photo of a wine stored before several were allowed', stored: { ...unlisted, photoId: 'p1' }, want: ['p1'] },
    { name: 'gives a wine stored without a photo an empty list', stored: { ...unlisted, photoId: null }, want: [] },
    { name: 'keeps a stored list', stored: { ...unlisted, photoIds: ['a', 'b'] }, want: ['a', 'b'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const wine = normalizeWine(c.stored)
      expect(wine.photoIds).toEqual(c.want)
      expect(wine).not.toHaveProperty('photoId')
    })
  }

  it('lists the photo of a version 1 wine', () => {
    const { wines } = migrateWinesV1([
      { id: 'w1', name: 'Chablis', producer: '', vintage: null, grapes: [], region: '', country: '', color: 'white', photoId: 'p1', bottlesOwned: 0, drinkBy: null, tasteAgainOn: null, createdAt: 0 },
    ])
    expect(normalizeData({ wines, tastings: [], cellars: [], movements: [] }).wines[0].photoIds).toEqual(['p1'])
  })
})

describe('legacyLayout', () => {
  // Before rows counted from the bottom, odd rows from the top were drawn half a slot to the right.
  for (let rows = 1; rows <= 6; rows++) {
    it(`draws ${rows} rows as before`, () => {
      const layout = legacyLayout(rows)
      const drawnRight = Array.from({ length: rows }, (_, fromTop) => {
        const offset = rowOffset(layout, rows - 1 - fromTop)
        return layout === 'diamond-right' ? offset === 'right' : offset === null
      })
      expect(drawnRight).toEqual(Array.from({ length: rows }, (_, fromTop) => fromTop % 2 === 1))
    })
  }
})

describe('migrateRacksV2', () => {
  const rack = (id: string, rows: number, layout: RackV2['layout']): RackV2 => ({ id, cellarId: 'main', name: '', columns: 3, rows, depth: 2, layout, position: 0 })
  const at = (rackId: string, layer: number, row: number, column: number) => place({ rackId, layer, row, column }, 'w')
  const racks = [rack('four', 4, 'diamond'), rack('five', 5, 'diamond'), rack('flat', 3, 'standing')]
  const cases = [
    { name: 'top row of a 4-row rack', p: at('four', 0, 0, 1), want: at('four', 0, 3, 1) },
    { name: 'bottom row of a 4-row rack', p: at('four', 1, 3, 2), want: at('four', 1, 0, 2) },
    { name: 'middle row of a 5-row rack', p: at('five', 0, 2, 0), want: at('five', 0, 2, 0) },
    { name: 'second row of a 5-row rack', p: at('five', 0, 1, 0), want: at('five', 0, 3, 0) },
    { name: 'standing rack', p: at('flat', 0, 0, 0), want: at('flat', 0, 2, 0) },
    { name: 'outside its rack', p: at('four', 0, 4, 0), want: at('four', 0, 4, 0) },
    { name: 'unknown rack', p: at('gone', 0, 1, 0), want: at('gone', 0, 1, 0) },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(migrateRacksV2(racks, [c.p]).placements).toEqual([c.want])
    })
  }

  it('gives diamond racks the shifted layout that keeps their drawing', () => {
    expect(migrateRacksV2(racks, []).racks.map((r) => r.layout)).toEqual(['diamond-left', 'diamond-right', 'standing'])
  })
})

describe('normalizeData', () => {
  it('normalizes wines, tastings, cellars, and movements together', () => {
    const { appellation: _a, lwin: _l, ...legacyWine } = makeWine({ grapes: ['Merlot'], grapeShares: { Merlot: 100, Syrah: 20 } })
    const { place: _p, ...legacyMove } = makeMovement()
    const legacyTasting = makeTasting({ sheet: emptySheet() })
    const data = normalizeData({
      wines: [legacyWine],
      tastings: [legacyTasting],
      cellars: [{ id: 'main', name: '', position: 0 }],
      movements: [legacyMove],
      racks: [],
      placements: [],
    })
    expect(data.wines[0]).toMatchObject({ appellation: '', lwin: null, grapeShares: { Merlot: 100 } })
    expect(data.tastings[0].sheet).toBeUndefined()
    expect(data.cellars[0].storage).toEqual({})
    expect(data.movements[0].place).toBe('')
  })
})
