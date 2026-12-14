import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decodePhotos, encodeBackup, parseBackup } from './backup'
import { deleteWine, putCellars, putMovements, putWine, putWineTasting, replaceAll, SlotTaken, snapshot, upgrade } from './db'
import { newCheck, startRun } from './checkRun'
import { defaultCellar, type RackV2 } from './migrate'
import { place } from './racks'
import { emptySheet } from './tasting'
import { makeMovement, makeTasting, makeWine } from './testing'
import type { Photo, Placement } from './types'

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
      want: { racks: ['cellarId'], placements: ['rackId', 'wineId'], cache: [], checks: [] },
    },
    { name: 'from v3 adds the cache and checks', oldVersion: 3, want: { cache: [], checks: [] } },
    { name: 'from v4 adds the checks', oldVersion: 4, want: { checks: [] } },
    { name: 'from v5 adds the checks only', oldVersion: 5, want: { checks: [] } },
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
        checks: [],
      },
    },
    { name: 'at v6 changes nothing', oldVersion: 6, want: {} },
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

/** An in-memory IndexedDB with the stores already created, enough for single-version reads and writes committed or aborted as a whole. */
function memoryIndexedDb() {
  const stores = new Map<string, Map<IDBValidKey, unknown>>()
  for (const name of ['wines', 'tastings', 'cellars', 'movements', 'racks', 'placements', 'photos', 'checks'])
    stores.set(name, new Map())
  const request = <T>(result: () => T) => {
    const r = {} as { result: T; onsuccess?: () => void }
    queueMicrotask(() => {
      r.result = result()
      r.onsuccess?.()
    })
    return r
  }
  const database = {
    transaction: () => {
      const writes: (() => void)[] = []
      const write = (apply: () => void) => {
        writes.push(apply)
        return request(() => undefined)
      }
      const objectStore = (name: string) => {
        const rows = stores.get(name)!
        return {
          put: (value: { id: string }, key?: IDBValidKey) => {
            const copy = structuredClone(value)
            return write(() => rows.set(key ?? value.id, copy))
          },
          get: (key: IDBValidKey) => request(() => rows.get(key)),
          delete: (key: IDBValidKey) => write(() => rows.delete(key)),
          clear: () => write(() => rows.clear()),
          getAll: () => request(() => [...rows.values()]),
          getKey: (key: string) => request(() => (rows.has(key) ? key : undefined)),
          index: (field: string) => ({
            getAll: (match: unknown) => request(() => [...rows.values()].filter((v) => (v as Record<string, unknown>)[field] === match)),
            getAllKeys: (match: unknown) =>
              request(() => [...rows.entries()].filter(([, v]) => (v as Record<string, unknown>)[field] === match).map(([k]) => k)),
          }),
        }
      }
      let aborted = false
      const tx = {
        objectStore,
        error: null,
        oncomplete: undefined as undefined | (() => void),
        onabort: undefined as undefined | (() => void),
        abort: () => {
          aborted = true
          tx.onabort?.()
        },
      }
      setTimeout(() => {
        if (aborted) return
        for (const apply of writes) apply()
        tx.oncomplete?.()
      })
      return tx
    },
  }
  return { open: () => request(() => database), stores }
}

describe('photo changes', () => {
  const fake = memoryIndexedDb()
  vi.stubGlobal('indexedDB', fake)
  const wine = makeWine({ photoIds: ['old', 'back'] })
  const photo = (id: string): Photo => ({ id, blob: new Blob([id], { type: 'image/jpeg' }) })

  beforeEach(async () => {
    for (const rows of fake.stores.values()) rows.clear()
    await putWine(wine, [photo('old'), photo('back')])
    await putCellars([defaultCellar()])
  })

  it('replaces a wine photo and deletes the old one', async () => {
    await putWine({ ...wine, photoIds: ['new', 'back'] }, [photo('new')], [], ['old'])
    const { data, photos } = await snapshot()
    expect(data.wines.map((w) => w.photoIds)).toEqual([['new', 'back']])
    expect(photos.map((p) => p.id).sort()).toEqual(['back', 'new'])
  })

  it('writes nothing when a later put throws', async () => {
    const unclonable = { ...wine, photoIds: ['new'], name: (() => 'x') as unknown as string }
    await expect(putWine(unclonable, [photo('new')], [], ['old', 'back'])).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve))
    const { data, photos } = await snapshot()
    expect(data.wines.map((w) => w.photoIds)).toEqual([['old', 'back']])
    expect(photos.map((p) => p.id).sort()).toEqual(['back', 'old'])
  })

  it('removes the wine photos', async () => {
    await putWine({ ...wine, photoIds: [] }, [], [], ['old', 'back'])
    const { data, photos } = await snapshot()
    expect(data.wines.map((w) => w.photoIds)).toEqual([[]])
    expect(photos).toEqual([])
  })

  it('deletes every photo with the wine, its tastings included', async () => {
    const { deleteWine, putTasting } = await import('./db')
    await putTasting(makeTasting({ sheet: { ...emptySheet(), photoIds: ['glass'] } }), [photo('glass')])
    await deleteWine(wine)
    const { data, photos } = await snapshot()
    expect(data.wines).toEqual([])
    expect(photos).toEqual([])
  })

  it('round-trips the photos of a wine and their crop through a backup', async () => {
    const crop = { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 as const }
    await putWine({ ...wine, photoIds: ['new', 'back'] }, [{ ...photo('new'), original: new Blob(['full']), crop }], [], ['old'])
    const before = await snapshot()
    const encode = async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString('base64')
    const backup = parseBackup(await encodeBackup(before.data, before.photos, encode, ''))!
    const images = decodePhotos(backup.photos, (data, type) => new Blob([Buffer.from(data, 'base64')], { type }))

    await replaceAll(backup, images)

    const after = await snapshot()
    expect(after.data.wines.map((w) => w.photoIds)).toEqual([['new', 'back']])
    const restored = after.photos.find((p) => p.id === 'new')!
    expect(await restored.blob.text()).toBe('new')
    expect(await restored.original?.text()).toBe('full')
    expect(restored.crop).toEqual(crop)
  })

  it('aborts replaceAll when a put throws so existing data stays intact', async () => {
    const unclonable = { ...wine, name: (() => 'x') as unknown as string }
    const bad = { wines: [unclonable], tastings: [], cellars: [], movements: [], racks: [], placements: [] }
    await expect(replaceAll(bad, [])).rejects.toThrow()
    await new Promise((resolve) => setTimeout(resolve))
    const after = await snapshot()
    expect(after.data.wines.map((w) => w.photoIds)).toEqual([['old', 'back']])
    expect(after.photos.map((p) => p.id).sort()).toEqual(['back', 'old'])
  })

  it('writes nothing when a slot that must be empty was filled by another tab', async () => {
    const theirs = place({ rackId: 'r', layer: 0, row: 0, column: 1 }, 'other')
    await putMovements([], [], [theirs])
    const add = makeMovement({ id: 'copy', wineId: wine.id })
    const slots = [place({ rackId: 'r', layer: 0, row: 0, column: 0 }, wine.id), place({ rackId: 'r', layer: 0, row: 0, column: 1 }, wine.id)]

    await expect(putMovements([add], [], slots, true)).rejects.toBeInstanceOf(SlotTaken)
    await new Promise((resolve) => setTimeout(resolve))
    const { data } = await snapshot()
    expect(data.movements).toEqual([])
    expect(data.placements).toEqual([theirs])

    await putMovements([add], [], slots.slice(0, 1), true)
    expect((await snapshot()).data.placements.map((p) => p.id).sort()).toEqual(['r/0/0/0', 'r/0/0/1'])
  })

  describe('tasted-only wine', () => {
    const tasted = makeWine({ id: 'w2', photoIds: ['label', 'neck'] })
    const tasting = makeTasting({ id: 't2', wineId: 'w2', sheet: { ...emptySheet(), photoIds: ['glass'] } })

    it('stores the wine, its tasting and both photos', async () => {
      await putWineTasting(tasted, tasting, [photo('label'), photo('neck'), photo('glass')])
      const { data, photos } = await snapshot()
      expect(data.wines.map((w) => w.id)).toEqual(['w1', 'w2'])
      expect(data.tastings).toEqual([tasting])
      expect(data.movements).toEqual([])
      expect(photos.map((p) => p.id).sort()).toEqual(['back', 'glass', 'label', 'neck', 'old'])
    })

    it('writes nothing when the tasting put throws', async () => {
      const unclonable = { ...tasting, notes: (() => 'x') as unknown as string }
      await expect(putWineTasting(tasted, unclonable, [photo('label'), photo('neck'), photo('glass')])).rejects.toThrow()
      await new Promise((resolve) => setTimeout(resolve))
      const { data, photos } = await snapshot()
      expect(data.wines.map((w) => w.id)).toEqual(['w1'])
      expect(data.tastings).toEqual([])
      expect(photos.map((p) => p.id).sort()).toEqual(['back', 'old'])
    })

    it('deletes the wine with its tasting and every photo', async () => {
      await putWineTasting(tasted, tasting, [photo('label'), photo('neck'), photo('glass')])
      await deleteWine(tasted)
      const { data, photos } = await snapshot()
      expect(data.wines.map((w) => w.id)).toEqual(['w1'])
      expect(data.tastings).toEqual([])
      expect(photos.map((p) => p.id).sort()).toEqual(['back', 'old'])
    })
  })

  it('deletes a cellar along with its racks and placements atomically', async () => {
    const { deleteCellar, putRacks, updatePlacements } = await import('./db')
    const cellar = { id: 'c2', name: 'Vault', position: 1, storage: {} }
    const rack = { id: 'r1', cellarId: 'c2', name: 'Wall', columns: 2, rows: 2, depth: 1, layout: 'lying' as const, position: 0 }
    const otherRack = { ...rack, id: 'r2', cellarId: 'main' }
    await putCellars([cellar])
    await putRacks([rack, otherRack])
    await updatePlacements([place({ rackId: 'r1', layer: 0, row: 0, column: 0 }, 'w1'), place({ rackId: 'r2', layer: 0, row: 0, column: 0 }, 'w1')], [])

    await deleteCellar('c2', [])
    const after = await snapshot()
    expect(after.data.cellars.map((c) => c.id)).toEqual(['main'])
    expect(after.data.racks.map((r) => r.id)).toEqual(['r2'])
    expect(after.data.placements.map((p) => p.rackId)).toEqual(['r2'])
  })
})

describe('collection check state', () => {
  it('saves, reads back and deletes the check', async () => {
    const { deleteCheck, getCheck, putCheck } = await import('./db')
    const state = startRun(newCheck(null, 1), ['w1'], 'all', 'claude-sonnet-5-5', 2)
    await putCheck(state)
    expect(await getCheck()).toEqual(state)
    await deleteCheck()
    expect(await getCheck()).toBeUndefined()
  })
})

describe('openDb', () => {
  it('deduplicates concurrent open calls, resets on error, and reopens after versionchange', async () => {
    vi.resetModules()
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const requests: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onblocked?: () => void }[] = []
    const open = vi.fn(() => {
      const r: (typeof requests)[number] = {}
      requests.push(r)
      return r
    })
    vi.stubGlobal('indexedDB', { open })
    const mod = await import('./db')

    const b1 = vi.fn()
    const b2 = vi.fn()
    const p1 = mod.openDb(b1)
    const p2 = mod.openDb(b2)
    expect(open).toHaveBeenCalledTimes(1)
    requests[0].onblocked?.()
    expect(b1).toHaveBeenCalledTimes(1)
    expect(b2).toHaveBeenCalledTimes(1)

    // First attempt fails -> next call should open a fresh request.
    requests[0].error = new Error('boom')
    requests[0].onerror?.()
    await expect(p1).rejects.toThrow('boom')
    await expect(p2).rejects.toThrow('boom')

    const d1 = { close: vi.fn(), onversionchange: undefined as (() => void) | undefined }
    const p3 = mod.openDb()
    const p4 = mod.openDb()
    expect(open).toHaveBeenCalledTimes(2)
    requests[1].result = d1
    requests[1].onsuccess?.()
    expect(await p3).toBe(d1)
    expect(await p4).toBe(d1)

    // Version change closes and clears cache so subsequent openDb opens again.
    d1.onversionchange?.()
    expect(d1.close).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)

    const d2 = { close: vi.fn(), onversionchange: undefined as (() => void) | undefined }
    const p5 = mod.openDb()
    expect(open).toHaveBeenCalledTimes(3)
    requests[2].result = d2
    requests[2].onsuccess?.()
    expect(await p5).toBe(d2)
    vi.unstubAllGlobals()
  })
})
