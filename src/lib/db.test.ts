import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeBackup, parseBackup } from './backup'
import { putCellars, putWine, replaceAll, snapshot, upgrade } from './db'
import { defaultCellar } from './migrate'
import { makeWine } from './testing'
import type { Photo } from './types'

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
    { name: 'at v4 changes nothing', oldVersion: 4, want: {} },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const { d, tx, created } = fakeDb()
      upgrade(d, tx, c.oldVersion)
      expect(created).toEqual(c.want)
    })
  }
})

/** An in-memory IndexedDB with the stores already created, enough for single-version reads and writes. */
function memoryIndexedDb() {
  const stores = new Map<string, Map<IDBValidKey, unknown>>()
  for (const name of ['wines', 'tastings', 'cellars', 'movements', 'racks', 'placements', 'photos'])
    stores.set(name, new Map())
  const request = <T>(result: () => T) => {
    const r = {} as { result: T; onsuccess?: () => void }
    queueMicrotask(() => {
      r.result = result()
      r.onsuccess?.()
    })
    return r
  }
  const objectStore = (name: string) => {
    const rows = stores.get(name)!
    return {
      put: (value: { id: string }) => request(() => rows.set(value.id, structuredClone(value))),
      delete: (key: IDBValidKey) => request(() => rows.delete(key)),
      clear: () => request(() => rows.clear()),
      getAll: () => request(() => [...rows.values()]),
    }
  }
  const database = {
    transaction: () => {
      const tx = { objectStore, oncomplete: undefined as undefined | (() => void) }
      setTimeout(() => tx.oncomplete?.())
      return tx
    },
  }
  return { open: () => request(() => database), stores }
}

describe('photo changes', () => {
  const fake = memoryIndexedDb()
  vi.stubGlobal('indexedDB', fake)
  const wine = makeWine({ photoId: 'old' })
  const photo = (id: string): Photo => ({ id, blob: new Blob([id], { type: 'image/jpeg' }) })

  beforeEach(async () => {
    for (const rows of fake.stores.values()) rows.clear()
    await putWine(wine, photo('old'))
    await putCellars([defaultCellar()])
  })

  it('replaces the wine photo and deletes the old one', async () => {
    await putWine({ ...wine, photoId: 'new' }, photo('new'), [], 'old')
    const { data, photos } = await snapshot()
    expect(data.wines.map((w) => w.photoId)).toEqual(['new'])
    expect(photos.map((p) => p.id)).toEqual(['new'])
  })

  it('removes the wine photo', async () => {
    await putWine({ ...wine, photoId: null }, null, [], 'old')
    const { data, photos } = await snapshot()
    expect(data.wines.map((w) => w.photoId)).toEqual([null])
    expect(photos).toEqual([])
  })

  it('round-trips a changed photo through a backup', async () => {
    await putWine({ ...wine, photoId: 'new' }, photo('new'), [], 'old')
    const before = await snapshot()
    const encode = async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString('base64')
    const backup = parseBackup(await encodeBackup(before.data, before.photos, encode, ''))!
    const images = backup.photos.map((p) => ({ id: p.id, blob: new Blob([Buffer.from(p.data, 'base64')], { type: p.mediaType }) }))

    await replaceAll(backup, images)

    const after = await snapshot()
    expect(after.data.wines.map((w) => w.photoId)).toEqual(['new'])
    expect(after.photos.map((p) => p.id)).toEqual(['new'])
    expect(await after.photos[0].blob.text()).toBe('new')
  })
})
