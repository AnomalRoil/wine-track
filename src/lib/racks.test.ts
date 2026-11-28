import { describe, expect, it } from 'vitest'
import { approvedDrops, canPlace, cellarLosing, freedSlots, holds, isShifted, legacyShift, matchesPerLayer, moveTransfers, outside, place, placementsOf, planMove, slotName, slotsFreed, stalePlacements, unplaced, type Slot } from './racks'
import { computeStock } from './stock'
import { makeMovement as mv } from './testing'
import type { Rack } from './types'

function rack(overrides: Partial<Rack> = {}): Rack {
  return { id: 'r1', cellarId: 'home', name: '', columns: 4, rows: 3, depth: 1, layout: 'lying', shift: 'right', position: 0, ...overrides }
}

const racks = [rack(), rack({ id: 'r2', position: 1, depth: 2 }), rack({ id: 'r3', cellarId: 'cave' })]
const stock = computeStock([
  mv({ id: 'a', wineId: 'w1', quantity: 3, cellarId: 'home' }),
  mv({ id: 'b', wineId: 'w2', quantity: 1, cellarId: 'home' }),
  mv({ id: 'c', wineId: 'w1', quantity: 2, cellarId: 'cave' }),
])

describe('isShifted', () => {
  const cases = [
    { name: 'above right, bottom row', rack: rack({ layout: 'diamond', rows: 4, shift: 'right' }), row: 3, want: false },
    { name: 'above right, second row from the bottom', rack: rack({ layout: 'diamond', rows: 4, shift: 'right' }), row: 2, want: true },
    { name: 'above right, third row from the bottom', rack: rack({ layout: 'diamond', rows: 4, shift: 'right' }), row: 1, want: false },
    { name: 'above left, bottom row', rack: rack({ layout: 'diamond', rows: 4, shift: 'left' }), row: 3, want: true },
    { name: 'above left, second row from the bottom', rack: rack({ layout: 'diamond', rows: 4, shift: 'left' }), row: 2, want: false },
    { name: 'above left, odd row count', rack: rack({ layout: 'diamond', rows: 3, shift: 'left' }), row: 0, want: true },
    { name: 'single row above right', rack: rack({ layout: 'diamond', rows: 1, shift: 'right' }), row: 0, want: false },
    { name: 'lying rack', rack: rack({ layout: 'lying', rows: 4, shift: 'right' }), row: 2, want: false },
    { name: 'standing rack', rack: rack({ layout: 'standing', rows: 4, shift: 'left' }), row: 3, want: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(isShifted(c.rack, c.row)).toBe(c.want)
    })
  }
})

describe('legacyShift', () => {
  // Before racks had a shift, odd rows counted from the top were shifted.
  for (let rows = 1; rows <= 6; rows++) {
    it(`draws ${rows} rows as before`, () => {
      const r = rack({ layout: 'diamond', rows, shift: legacyShift(rows) })
      const got = Array.from({ length: rows }, (_, row) => isShifted(r, row))
      expect(got).toEqual(Array.from({ length: rows }, (_, row) => row % 2 === 1))
    })
  }
})

describe('slotName', () => {
  const cases = [
    { row: 0, column: 0, want: 'A1' },
    { row: 1, column: 2, want: 'B3' },
    { row: 25, column: 23, want: 'Z24' },
  ]
  for (const c of cases) {
    it(`row ${c.row} column ${c.column}`, () => {
      expect(slotName(c)).toBe(c.want)
    })
  }
})

describe('outside', () => {
  const placements = [
    place({ rackId: 'r2', layer: 0, row: 0, column: 3 }, 'w1'),
    place({ rackId: 'r2', layer: 1, row: 0, column: 0 }, 'w1'),
    place({ rackId: 'r2', layer: 0, row: 2, column: 0 }, 'w1'),
    place({ rackId: 'r1', layer: 0, row: 2, column: 3 }, 'w1'),
  ]
  const cases = [
    { name: 'same size', next: rack({ id: 'r2', depth: 2 }), want: [] },
    { name: 'fewer columns', next: rack({ id: 'r2', depth: 2, columns: 3 }), want: ['r2/0/0/3'] },
    { name: 'fewer rows', next: rack({ id: 'r2', depth: 2, rows: 2 }), want: ['r2/0/2/0'] },
    { name: 'single layer', next: rack({ id: 'r2', depth: 1 }), want: ['r2/1/0/0'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(outside(c.next, placements).map((p) => p.id)).toEqual(c.want)
    })
  }
})

describe('unplaced and placementsOf', () => {
  const placements = [
    place({ rackId: 'r2', layer: 0, row: 0, column: 0 }, 'w1'),
    place({ rackId: 'r1', layer: 0, row: 1, column: 1 }, 'w1'),
    place({ rackId: 'r3', layer: 0, row: 0, column: 0 }, 'w1'),
    place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w2'),
  ]
  it('counts in-stock bottles of the cellar not in a slot', () => {
    expect(unplaced(stock, racks, placements, 'home')).toEqual(new Map([['w1', 1]]))
    expect(unplaced(stock, racks, placements, 'cave')).toEqual(new Map([['w1', 1]]))
  })
  it('lists a wine’s slots in the cellar, rack order first', () => {
    expect(placementsOf(racks, placements, 'w1', 'home').map((p) => p.id)).toEqual(['r1/0/1/1', 'r2/0/0/0'])
  })
})

describe('slotsFreed', () => {
  const cases = [
    { name: 'enough unplaced bottles', available: 5, quantity: 2, placed: 3, want: 0 },
    { name: 'some placed bottles leave', available: 5, quantity: 4, placed: 3, want: 2 },
    { name: 'everything leaves', available: 3, quantity: 3, placed: 3, want: 3 },
    { name: 'nothing placed', available: 3, quantity: 3, placed: 0, want: 0 },
    { name: 'more than available', available: 2, quantity: 5, placed: 2, want: 2 },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(slotsFreed(c.available, c.quantity, c.placed)).toBe(c.want)
    })
  }
})

describe('stalePlacements', () => {
  const cases = [
    { name: 'valid placement', p: place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w2'), stale: false },
    { name: 'unknown wine', p: place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'gone'), stale: true },
    { name: 'unknown rack', p: place({ rackId: 'gone', layer: 0, row: 0, column: 0 }, 'w2'), stale: true },
    { name: 'outside the rack', p: place({ rackId: 'r1', layer: 1, row: 0, column: 0 }, 'w2'), stale: true },
    { name: 'wine not in this cellar', p: place({ rackId: 'r3', layer: 0, row: 0, column: 0 }, 'w2'), stale: true },
  ]
  const wines = new Set(['w1', 'w2'])
  for (const c of cases) {
    it(c.name, () => {
      expect(stalePlacements(wines, racks, [c.p], stock)).toEqual(c.stale ? [c.p] : [])
    })
  }

  it('frees the last slots when more are placed than in stock', () => {
    const placements = [
      place({ rackId: 'r2', layer: 1, row: 0, column: 0 }, 'w1'),
      place({ rackId: 'r1', layer: 0, row: 0, column: 1 }, 'w1'),
      place({ rackId: 'r2', layer: 0, row: 0, column: 0 }, 'w1'),
      place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1'),
    ]
    expect(stalePlacements(wines, racks, placements, stock).map((p) => p.id)).toEqual(['r2/1/0/0'])
  })
})

describe('matchesPerLayer', () => {
  const placements = [
    place({ rackId: 'r2', layer: 1, row: 0, column: 0 }, 'w1'),
    place({ rackId: 'r2', layer: 1, row: 0, column: 1 }, 'w1'),
    place({ rackId: 'r2', layer: 0, row: 0, column: 0 }, 'w2'),
    place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1'),
  ]
  const cases = [
    { name: 'back layer only', rack: racks[1], wines: ['w1'], want: [0, 2] },
    { name: 'both layers', rack: racks[1], wines: ['w1', 'w2'], want: [1, 2] },
    { name: 'no match', rack: racks[1], wines: ['w3'], want: [0, 0] },
    { name: 'single layer rack', rack: racks[0], wines: ['w1'], want: [1] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(matchesPerLayer(c.rack, placements, new Set(c.wines))).toEqual(c.want)
    })
  }
})

describe('cellarLosing', () => {
  const cases = [
    { name: 'addition', m: mv({ kind: 'add', cellarId: 'home' }), want: 'home' },
    { name: 'transfer', m: mv({ kind: 'transfer', cellarId: 'home', toCellarId: 'cave' }), want: 'cave' },
    { name: 'consumption', m: mv({ kind: 'consume', cellarId: 'home' }), want: null },
    { name: 'adjustment', m: mv({ kind: 'adjust', cellarId: 'home' }), want: null },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(cellarLosing(c.m)).toBe(c.want)
    })
  }
})

describe('moveTransfers', () => {
  const cases = [
    { name: 'same cellar', moved: 'w1', swapped: null, from: 'home', to: 'home', want: [] },
    { name: 'into an empty slot', moved: 'w1', swapped: null, from: 'home', to: 'cave', want: [['w1', 'home', 'cave']] },
    {
      name: 'swap with another wine',
      moved: 'w1',
      swapped: 'w2',
      from: 'home',
      to: 'cave',
      want: [
        ['w1', 'home', 'cave'],
        ['w2', 'cave', 'home'],
      ],
    },
    { name: 'swap with the same wine', moved: 'w1', swapped: 'w1', from: 'home', to: 'cave', want: [] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = moveTransfers(c.moved, c.swapped, c.from, c.to, '2026-10-09', () => 'id')
      expect(got.map((m) => [m.wineId, m.cellarId, m.toCellarId])).toEqual(c.want)
      for (const m of got) expect([m.kind, m.quantity, m.date]).toEqual(['transfer', 1, '2026-10-09'])
    })
  }
})

describe('planMove', () => {
  const from = place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1')
  const free = { rackId: 'r3', layer: 0, row: 1, column: 1 }
  const taken = place({ rackId: 'r1', layer: 0, row: 2, column: 3 }, 'w2')
  const cases = [
    {
      name: 'into an empty slot of another cellar',
      racks,
      placements: [from],
      to: free,
      want: { put: [place(free, 'w1')], freed: [from.id], transfers: [['w1', 'home', 'cave']] },
    },
    {
      name: 'swap within the cellar',
      racks,
      placements: [from, taken],
      to: taken,
      want: { put: [place(taken, 'w1'), place(from, 'w2')], freed: [], transfers: [] },
    },
    { name: 'onto itself', racks, placements: [from], to: from, want: null },
    { name: 'source slot emptied', racks, placements: [], to: free, want: null },
    { name: 'source slot holds another wine', racks, placements: [{ ...from, wineId: 'w2' }], to: free, want: null },
    { name: 'source rack deleted', racks: racks.slice(1), placements: [from], to: free, want: null },
    { name: 'source slot resized away', racks: [rack({ rows: 0 }), ...racks.slice(1)], placements: [from], to: free, want: null },
    { name: 'target outside its rack', racks, placements: [from], to: { ...free, row: 9 }, want: null },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = planMove(from, c.to, c.racks, c.placements, '2026-10-09', () => 'id')
      const shape = got && { ...got, transfers: got.transfers.map((m) => [m.wineId, m.cellarId, m.toCellarId]) }
      expect(shape).toEqual(c.want)
    })
  }
})

describe('canPlace', () => {
  // home holds 3 w1 and 1 w2; w2 already sits in r1.
  const placements = [place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w2')]
  const slot = (overrides: Partial<Slot> = {}): Slot => ({ rackId: 'r1', layer: 0, row: 1, column: 1, ...overrides })
  const cases = [
    { name: 'empty slot, unplaced bottle', slot: slot(), wineId: 'w1', want: true },
    { name: 'filled slot', slot: slot({ row: 0, column: 0 }), wineId: 'w1', want: false },
    { name: 'every bottle placed', slot: slot(), wineId: 'w2', want: false },
    { name: 'no bottle in the rack cellar', slot: slot({ rackId: 'r3' }), wineId: 'w2', want: false },
    { name: 'row removed by a resize', slot: slot({ row: 3 }), wineId: 'w1', want: false },
    { name: 'back layer of a single-layer rack', slot: slot({ layer: 1 }), wineId: 'w1', want: false },
    { name: 'unknown rack', slot: slot({ rackId: 'gone' }), wineId: 'w1', want: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(canPlace(c.slot, c.wineId, racks, placements, stock)).toBe(c.want)
    })
  }
})

describe('approvedDrops', () => {
  const placements = [place({ rackId: 'r1', layer: 0, row: 2, column: 0 }, 'w1'), place({ rackId: 'r1', layer: 0, row: 2, column: 1 }, 'w1')]
  const cases = [
    { name: 'nothing dropped', next: rack(), approved: [], want: [] },
    { name: 'every drop approved', next: rack({ rows: 2 }), approved: ['r1/0/2/0', 'r1/0/2/1'], want: ['r1/0/2/0', 'r1/0/2/1'] },
    { name: 'a drop not approved', next: rack({ rows: 2 }), approved: ['r1/0/2/0'], want: null },
    { name: 'approved bottle already gone', next: rack({ rows: 2 }), approved: ['r1/0/2/0', 'r1/0/2/1', 'r1/0/1/3'], want: ['r1/0/2/0', 'r1/0/2/1'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(approvedDrops(c.next, placements, c.approved)).toEqual(c.want)
    })
  }
})

describe('holds', () => {
  const bottle = place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1')
  const cases = [
    { name: 'same bottle', placements: [bottle], want: true },
    { name: 'slot emptied', placements: [], want: false },
    { name: 'another wine swapped in', placements: [{ ...bottle, wineId: 'w2' }], want: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(holds(c.placements, bottle)).toBe(c.want)
    })
  }
})

describe('freedSlots', () => {
  // home: w1 3 bottles, 2 in slots.
  const a = place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1')
  const b = place({ rackId: 'r1', layer: 0, row: 0, column: 1 }, 'w1')
  const loss = (quantity: number) => [{ wineId: 'w1', cellarId: 'home', quantity }]
  const cases = [
    { name: 'no loss', losses: [], chosen: [], placements: [a, b], want: [] },
    { name: 'unplaced bottle leaves', losses: loss(1), chosen: [], placements: [a, b], want: [] },
    { name: 'chosen slot empties', losses: loss(2), chosen: [b.id], placements: [a, b], want: [b.id] },
    { name: 'choice missing', losses: loss(2), chosen: [], placements: [a, b], want: null },
    { name: 'every slot empties', losses: loss(3), chosen: [], placements: [a, b], want: [a.id, b.id] },
    { name: 'losses summed', losses: [...loss(1), ...loss(2)], chosen: [], placements: [a, b], want: [a.id, b.id] },
    { name: 'chosen slot emptied meanwhile', losses: loss(2), chosen: [b.id], placements: [a], want: null },
    { name: 'choice no longer needed', losses: loss(1), chosen: [b.id], placements: [a, b], want: null },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(freedSlots(c.losses, c.chosen, racks, c.placements, stock)).toEqual(c.want)
    })
  }
})
