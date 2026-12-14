import type { CheckState } from './checkRun'
import type { LwinMeta } from './lwin'
import { defaultCellar, migrateRacksV2, migrateWinesV1, type RackV2, type WineV1 } from './migrate'
import type { Cellar, Movement, Photo, Placement, Rack, Tasting, Wine } from './types'

const DB_NAME = 'wine-track'
const DB_VERSION = 6

let db: IDBDatabase | null = null
let opening: Promise<IDBDatabase> | null = null
const blockedListeners = new Set<() => void>()

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/**
 * Opens the database, deduplicating concurrent calls. `onblocked` runs while a
 * tab still holding an older version keeps the upgrade from starting.
 */
export function openDb(onblocked?: () => void): Promise<IDBDatabase> {
  if (db) return Promise.resolve(db)
  if (onblocked) blockedListeners.add(onblocked)
  if (!opening) {
    opening = (async () => {
      try {
        const r = indexedDB.open(DB_NAME, DB_VERSION)
        r.onupgradeneeded = (e) => upgrade(r.result, r.transaction!, e.oldVersion)
        r.onblocked = () => {
          for (const cb of blockedListeners) cb()
        }
        const opened = await req(r)
        // A newer version opened in another tab: this code no longer matches the schema.
        opened.onversionchange = () => {
          opened.close()
          db = null
          opening = null
          location.reload()
        }
        db = opened
        return opened
      } finally {
        opening = null
        blockedListeners.clear()
      }
    })()
  }
  return opening
}

/** Creates and migrates the stores of a database at `oldVersion` up to DB_VERSION. */
export function upgrade(d: IDBDatabase, tx: IDBTransaction, oldVersion: number): void {
  if (oldVersion < 1) {
    d.createObjectStore('wines', { keyPath: 'id' })
    d.createObjectStore('tastings', { keyPath: 'id' }).createIndex('wineId', 'wineId')
    d.createObjectStore('photos', { keyPath: 'id' })
  }
  if (oldVersion < 2) {
    d.createObjectStore('cellars', { keyPath: 'id' }).put(defaultCellar())
    d.createObjectStore('movements', { keyPath: 'id' }).createIndex('wineId', 'wineId')
    const wines = tx.objectStore('wines')
    wines.getAll().onsuccess = (ev) => {
      const old = (ev.target as IDBRequest<WineV1[]>).result
      const migrated = migrateWinesV1(old)
      for (const w of migrated.wines) wines.put(w)
      for (const m of migrated.movements) tx.objectStore('movements').put(m)
    }
  }
  if (oldVersion < 3) {
    d.createObjectStore('racks', { keyPath: 'id' }).createIndex('cellarId', 'cellarId')
    const placements = d.createObjectStore('placements', { keyPath: 'id' })
    placements.createIndex('rackId', 'rackId')
    placements.createIndex('wineId', 'wineId')
  }
  if (oldVersion < 4) {
    // Downloaded reference data, keyed by name; never part of a backup.
    d.createObjectStore('cache')
  }
  if (oldVersion >= 3 && oldVersion < 5) {
    const racks = tx.objectStore('racks')
    const placements = tx.objectStore('placements')
    racks.getAll().onsuccess = (ev) => {
      const stored = (ev.target as IDBRequest<RackV2[]>).result
      placements.getAll().onsuccess = (ev) => {
        const migrated = migrateRacksV2(stored, (ev.target as IDBRequest<Placement[]>).result)
        for (const r of migrated.racks) racks.put(r)
        // Ids derive from the row, so every placement gets a new key.
        placements.clear()
        for (const p of migrated.placements) placements.put(p)
      }
    }
  }
  if (oldVersion < 6) {
    // The collection check in progress and its results, keyed by name; never part of a backup.
    d.createObjectStore('checks')
  }
}

export interface Data {
  wines: Wine[]
  tastings: Tasting[]
  cellars: Cellar[]
  movements: Movement[]
  racks: Rack[]
  placements: Placement[]
}

const DATA_STORES = ['wines', 'tastings', 'cellars', 'movements', 'racks', 'placements'] as const
const ALL_STORES = [...DATA_STORES, 'photos'] as const

async function write(stores: string | readonly string[], fn: (tx: IDBTransaction) => void | Promise<void>): Promise<void> {
  const d = await openDb()
  const tx = d.transaction(stores as string | string[], 'readwrite')
  const finished = done(tx)
  try {
    await fn(tx)
  } catch (e) {
    // A put that throws synchronously, such as a DataCloneError, would otherwise commit the requests queued before it.
    try {
      tx.abort()
    } catch {
      // Transaction already aborted or finished.
    }
    finished.catch(() => {})
    throw e
  }
  await finished
}

export async function loadAll(onblocked?: () => void): Promise<Data> {
  const d = await openDb(onblocked)
  return readData(d.transaction(DATA_STORES))
}

/** Reads every record and photo in one transaction, so the records match the photos they reference. */
export async function snapshot(): Promise<{ data: Data; photos: Photo[] }> {
  const d = await openDb()
  const tx = d.transaction(ALL_STORES)
  const [data, photos] = await Promise.all([readData(tx), req(tx.objectStore('photos').getAll() as IDBRequest<Photo[]>)])
  return { data, photos }
}

async function readData(tx: IDBTransaction): Promise<Data> {
  const [wines, tastings, cellars, movements, racks, placements] = await Promise.all([
    req(tx.objectStore('wines').getAll() as IDBRequest<Wine[]>),
    req(tx.objectStore('tastings').getAll() as IDBRequest<Tasting[]>),
    req(tx.objectStore('cellars').getAll() as IDBRequest<Cellar[]>),
    req(tx.objectStore('movements').getAll() as IDBRequest<Movement[]>),
    req(tx.objectStore('racks').getAll() as IDBRequest<Rack[]>),
    req(tx.objectStore('placements').getAll() as IDBRequest<Placement[]>),
  ])
  return { wines, tastings, cellars, movements, racks, placements }
}

/** Saves a wine with its new photos and stock additions, deleting the photos it dropped, atomically. */
export function putWine(wine: Wine, photos: Photo[] = [], movements: Movement[] = [], droppedPhotoIds: string[] = []): Promise<void> {
  return write(['wines', 'photos', 'movements'], (tx) => {
    for (const p of photos) tx.objectStore('photos').put(p)
    for (const id of droppedPhotoIds) tx.objectStore('photos').delete(id)
    tx.objectStore('wines').put(wine)
    for (const m of movements) tx.objectStore('movements').put(m)
  })
}

/** Saves a new wine with its first tasting and the photos either references, atomically. */
export function putWineTasting(wine: Wine, tasting: Tasting, photos: Photo[]): Promise<void> {
  return write(['wines', 'tastings', 'photos'], (tx) => {
    for (const p of photos) tx.objectStore('photos').put(p)
    tx.objectStore('wines').put(wine)
    tx.objectStore('tastings').put(tasting)
  })
}

/** Deletes the wine plus its tastings, movements, placements and photos in one transaction. */
export function deleteWine(wine: Wine): Promise<void> {
  return write(['wines', 'tastings', 'movements', 'placements', 'photos'], async (tx) => {
    tx.objectStore('wines').delete(wine.id)
    for (const id of wine.photoIds) tx.objectStore('photos').delete(id)
    const tastings = await req(tx.objectStore('tastings').index('wineId').getAll(wine.id) as IDBRequest<Tasting[]>)
    for (const tasting of tastings) {
      tx.objectStore('tastings').delete(tasting.id)
      for (const id of tasting.sheet?.photoIds ?? []) tx.objectStore('photos').delete(id)
    }
    for (const name of ['movements', 'placements'] as const) {
      const keys = await req(tx.objectStore(name).index('wineId').getAllKeys(wine.id))
      for (const key of keys) tx.objectStore(name).delete(key)
    }
  })
}

/** Thrown by putMovements when a slot it must find empty holds a bottle, written by another tab. */
export class SlotTaken extends Error {
  constructor() {
    super('slot already filled')
    this.name = 'SlotTaken'
  }
}

/**
 * Records movements, empties the slots of the bottles that left and fills `placed`, atomically.
 * With `vacant`, writes nothing and throws SlotTaken when a slot of `placed` is already filled.
 */
export function putMovements(movements: Movement[], freed: string[] = [], placed: Placement[] = [], vacant = false): Promise<void> {
  return write(['movements', 'placements'], async (tx) => {
    if (vacant) {
      const held = await Promise.all(placed.map((p) => req(tx.objectStore('placements').getKey(p.id))))
      if (held.some((key) => key !== undefined)) throw new SlotTaken()
    }
    for (const m of movements) tx.objectStore('movements').put(m)
    for (const id of freed) tx.objectStore('placements').delete(id)
    for (const p of placed) tx.objectStore('placements').put(p)
  })
}

/** Deletes a movement and empties the slots of the bottles it no longer accounts for, atomically. */
export function deleteMovement(id: string, freed: string[] = []): Promise<void> {
  return write(['movements', 'placements'], (tx) => {
    tx.objectStore('movements').delete(id)
    for (const p of freed) tx.objectStore('placements').delete(p)
  })
}

export function putCellars(cellars: Cellar[]): Promise<void> {
  return write('cellars', (tx) => {
    for (const c of cellars) tx.objectStore('cellars').put(c)
  })
}

/** Deletes a cellar and its racks after recording the movements that empty it, atomically. */
export function deleteCellar(id: string, emptying: Movement[]): Promise<void> {
  return write(['cellars', 'movements', 'racks', 'placements'], async (tx) => {
    for (const m of emptying) tx.objectStore('movements').put(m)
    tx.objectStore('cellars').delete(id)
    const rackIds = await req(tx.objectStore('racks').index('cellarId').getAllKeys(id))
    await Promise.all(rackIds.map((rackId) => deleteRackIn(tx, rackId as string)))
  })
}

/** Adds the wines, cellars and movements of an import in one transaction. */
export function putImport(data: Pick<Data, 'wines' | 'cellars' | 'movements'>): Promise<void> {
  return write(['wines', 'cellars', 'movements'], (tx) => {
    for (const w of data.wines) tx.objectStore('wines').put(w)
    for (const c of data.cellars) tx.objectStore('cellars').put(c)
    for (const m of data.movements) tx.objectStore('movements').put(m)
  })
}

/** Saves racks and removes the placements a resize left outside them, atomically. */
export function putRacks(racks: Rack[], dropped: string[] = []): Promise<void> {
  return write(['racks', 'placements'], (tx) => {
    for (const r of racks) tx.objectStore('racks').put(r)
    for (const id of dropped) tx.objectStore('placements').delete(id)
  })
}

export function deleteRack(id: string): Promise<void> {
  return write(['racks', 'placements'], (tx) => deleteRackIn(tx, id))
}

async function deleteRackIn(tx: IDBTransaction, id: string): Promise<void> {
  tx.objectStore('racks').delete(id)
  const placements = tx.objectStore('placements')
  const keys = await req(placements.index('rackId').getAllKeys(id))
  for (const key of keys) placements.delete(key)
}

export function updatePlacements(put: Placement[], remove: string[]): Promise<void> {
  return write('placements', (tx) => {
    for (const id of remove) tx.objectStore('placements').delete(id)
    for (const p of put) tx.objectStore('placements').put(p)
  })
}

/** Saves a tasting with its new photos and deletes the photos it no longer uses, atomically. */
export function putTasting(tasting: Tasting, added: Photo[] = [], removedPhotoIds: string[] = []): Promise<void> {
  return write(['tastings', 'photos'], (tx) => {
    tx.objectStore('tastings').put(tasting)
    for (const p of added) tx.objectStore('photos').put(p)
    for (const id of removedPhotoIds) tx.objectStore('photos').delete(id)
  })
}

export function deleteTasting(tasting: Tasting): Promise<void> {
  return write(['tastings', 'photos'], (tx) => {
    tx.objectStore('tastings').delete(tasting.id)
    for (const id of tasting.sheet?.photoIds ?? []) tx.objectStore('photos').delete(id)
  })
}

export function putPhotos(photos: Photo[]): Promise<void> {
  return write('photos', (tx) => {
    for (const p of photos) tx.objectStore('photos').put(p)
  })
}

export async function getPhoto(id: string): Promise<Photo | undefined> {
  const d = await openDb()
  const tx = d.transaction('photos')
  return req(tx.objectStore('photos').get(id) as IDBRequest<Photo | undefined>)
}

/** Replaces the entire database content in one transaction (backup import). */
export function replaceAll(data: Data, photos: Photo[]): Promise<void> {
  return write(ALL_STORES, (tx) => {
    for (const name of ALL_STORES) tx.objectStore(name).clear()
    for (const w of data.wines) tx.objectStore('wines').put(w)
    for (const t of data.tastings) tx.objectStore('tastings').put(t)
    for (const c of data.cellars) tx.objectStore('cellars').put(c)
    for (const m of data.movements) tx.objectStore('movements').put(m)
    for (const r of data.racks) tx.objectStore('racks').put(r)
    for (const p of data.placements) tx.objectStore('placements').put(p)
    for (const p of photos) tx.objectStore('photos').put(p)
  })
}

/** The wine names database as downloaded: its description and the decompressed data file. */
export interface LwinCache {
  meta: LwinMeta
  data: Blob
}

const LWIN_KEY = 'lwin'

export async function getLwin(): Promise<LwinCache | undefined> {
  const d = await openDb()
  return req(d.transaction('cache').objectStore('cache').get(LWIN_KEY) as IDBRequest<LwinCache | undefined>)
}

export function putLwin(cache: LwinCache): Promise<void> {
  return write('cache', (tx) => {
    tx.objectStore('cache').put(cache, LWIN_KEY)
  })
}

export function deleteLwin(): Promise<void> {
  return write('cache', (tx) => {
    tx.objectStore('cache').delete(LWIN_KEY)
  })
}

/**
 * Reads the wine names database from a worker, through a short-lived connection
 * at the current version so it never upgrades nor blocks the page's upgrades.
 */
export async function readLwin(): Promise<LwinCache | undefined> {
  const r = indexedDB.open(DB_NAME)
  // The page creates the database; a worker must not create an empty one first.
  r.onupgradeneeded = () => r.transaction!.abort()
  const d = await req(r)
  try {
    if (!d.objectStoreNames.contains('cache')) return undefined
    return await req(d.transaction('cache').objectStore('cache').get(LWIN_KEY) as IDBRequest<LwinCache | undefined>)
  } finally {
    d.close()
  }
}

const CHECK_KEY = 'current'

export async function getCheck(): Promise<CheckState | undefined> {
  const d = await openDb()
  return req(d.transaction('checks').objectStore('checks').get(CHECK_KEY) as IDBRequest<CheckState | undefined>)
}

export function putCheck(state: CheckState): Promise<void> {
  return write('checks', (tx) => {
    tx.objectStore('checks').put(state, CHECK_KEY)
  })
}

export function deleteCheck(): Promise<void> {
  return write('checks', (tx) => {
    tx.objectStore('checks').delete(CHECK_KEY)
  })
}
