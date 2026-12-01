import { describe, expect, it } from 'vitest'
import { upgrade } from './db'
import type { RackV2 } from './migrate'
import { place } from './racks'
import type { Placement } from './types'

/** Records the stores and indexes an upgrade creates. */
function fakeDb() {
  const created: Record<string, string[]> = {}
  const store = (name: string) => ({
    createIndex: (index: string) => created[name].push(index),
    put: () => {},
    getAll: () => ({}),
  })
  const d = {
    createObjectStore: (name: string) => {
      created[name] = []
      return store(name)
    },
  }
  const tx = { objectStore: store }
  return { d: d as unknown as IDBDatabase, tx: tx as unknown as IDBTransaction, created }
}

describe('upgrade', () => {
  const cases = [
    {
      name: 'from v2 adds racks, placements and the cache',
      oldVersion: 2,
      want: { racks: ['cellarId'], placements: ['rackId', 'wineId'], cache: [] },
    },
    { name: 'from v3 adds the cache only', oldVersion: 3, want: { cache: [] } },
    { name: 'from v4 adds no store', oldVersion: 4, want: {} },
    {
      name: 'from scratch creates every store',
      oldVersion: 0,
      want: {
        wines: [],
        tastings: ['wineId'],
        photos: [],
        cellars: [],
        movements: ['wineId'],
        racks: ['cellarId'],
        placements: ['rackId', 'wineId'],
        cache: [],
      },
    },
    { name: 'at v5 changes nothing', oldVersion: 5, want: {} },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const { d, tx, created } = fakeDb()
      upgrade(d, tx, c.oldVersion)
      expect(created).toEqual(c.want)
    })
  }
})

/** Holds records per store; getAll answers once `flush` runs. */
function storedDb(records: Record<string, { id: string }[]>) {
  const pending: (() => void)[] = []
  const store = (name: string) => ({
    getAll: () => {
      const r: { result: unknown; onsuccess: ((ev: unknown) => void) | null } = { result: structuredClone(records[name]), onsuccess: null }
      pending.push(() => r.onsuccess?.({ target: r }))
      return r
    },
    put: (v: { id: string }) => (records[name] = [...records[name].filter((x) => x.id !== v.id), v]),
    clear: () => (records[name] = []),
  })
  const flush = () => {
    while (pending.length > 0) pending.shift()!()
  }
  return { tx: { objectStore: store } as unknown as IDBTransaction, flush }
}

describe('upgrade to v5', () => {
  const rack = (id: string, rows: number): RackV2 => ({ id, cellarId: 'main', name: '', columns: 2, rows, depth: 1, layout: 'diamond', position: 0 })
  const at = (rackId: string, row: number, column: number): Placement => place({ rackId, layer: 0, row, column }, 'w')

  for (const oldVersion of [3, 4]) {
    it(`from v${oldVersion} counts rows from the bottom and keeps the drawing`, () => {
      const records = {
        racks: [rack('four', 4), rack('five', 5)],
        placements: [at('four', 0, 0), at('four', 1, 1), at('five', 0, 1), at('five', 4, 0)],
      }
      const { tx, flush } = storedDb(records)
      upgrade({ createObjectStore: () => ({}) } as unknown as IDBDatabase, tx, oldVersion)
      flush()
      expect(records.racks.map((r) => r.layout)).toEqual(['diamond-left', 'diamond-right'])
      expect(records.placements).toEqual([at('four', 3, 0), at('four', 2, 1), at('five', 4, 1), at('five', 0, 0)])
    })
  }
})
