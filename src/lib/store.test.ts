import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeBackup, parseBackup } from './backup'
import { parseImport } from './csvImport'
import * as db from './db'
import { place } from './racks'
import { recent } from './recent.svelte'
import { tastedOnly } from './stock'
import { emptySheet } from './tasting'
import {
  addMovements,
  addTastedWine,
  addToWine,
  addWine,
  applyImport,
  copyBottle,
  backupSnapshot,
  currentStock,
  drink,
  fillWines,
  initStore,
  moveBottle,
  patchCellar,
  placeBottle,
  removeCellar,
  removeMovement,
  removeRack,
  removeTasting,
  removeWine,
  photoTextRevision,
  savePhotoTexts,
  saveThumb,
  replaceTastingPhoto,
  restore,
  patchWine,
  saveTasting,
  setWineValue,
  store,
  storeGeneration,
  swapCellars,
  unplace,
  updateRack,
} from './store.svelte'
import { makeMovement as mv, makeTasting, makeWine } from './testing'
import type { Cellar, Rack } from './types'

vi.mock('./db', () => ({
  deleteCellar: vi.fn(),
  deleteMovement: vi.fn(),
  deleteRack: vi.fn(),
  deleteTasting: vi.fn(),
  deleteWine: vi.fn(),
  getPhoto: vi.fn(),
  loadAll: vi.fn(),
  putCellars: vi.fn(),
  putImport: vi.fn(),
  putMovements: vi.fn(),
  putPhotos: vi.fn(),
  putRacks: vi.fn(),
  putTasting: vi.fn(),
  putWine: vi.fn(),
  putWineTasting: vi.fn(),
  replaceAll: vi.fn(),
  SlotTaken: class extends Error {},
  snapshot: vi.fn(),
  updatePlacements: vi.fn(),
}))

/** Holds every db write until the test releases it. */
let pending: (() => void)[] = []
const deferred = () => new Promise<void>((resolve) => pending.push(resolve))

/** Releases the held db writes in order until every task has settled. */
async function release(...tasks: Promise<unknown>[]): Promise<void> {
  let settled = false
  const all = Promise.allSettled(tasks).then(() => (settled = true))
  for (let i = 0; ; i++) {
    await vi.waitFor(() => expect(settled || pending.length > i).toBe(true))
    if (settled) break
    pending[i]()
  }
  await all
}

const cellar = (id: string, position = 0): Cellar => ({ id, name: id, position, storage: {} })
const rack: Rack = { id: 'r', cellarId: 'home', name: '', columns: 2, rows: 3, depth: 1, layout: 'lying', position: 0 }

beforeEach(() => {
  pending = []
  for (const write of [db.deleteCellar, db.deleteMovement, db.deleteRack, db.deleteTasting, db.deleteWine, db.putCellars, db.putImport, db.putMovements, db.putPhotos, db.putRacks, db.putTasting, db.putWine, db.putWineTasting, db.replaceAll, db.updatePlacements])
    vi.mocked(write).mockReset().mockImplementation(deferred)
  vi.mocked(db.loadAll).mockReset()
  Object.assign(store, {
    wines: [makeWine()],
    tastings: [],
    cellars: [cellar('home')],
    movements: [],
    racks: [],
    placements: [],
  })
})

it('builds each queued cellar write on the one before', async () => {
  store.cellars = [cellar('c'), cellar('d', 1)]

  const answer = patchCellar('c', (c) => ({ ...c, storage: { temperature: 'cool' } }))
  const reorder = swapCellars('c', 'd')
  const rename = patchCellar('c', (c) => ({ ...c, name: 'Home' }))
  await release(answer, reorder, rename)

  expect(store.cellars.find((c) => c.id === 'c')).toEqual({ id: 'c', name: 'Home', position: 1, storage: { temperature: 'cool' } })
})

it('records one movement when the last bottle is drunk twice', async () => {
  const bottle = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1')
  store.racks = [rack]
  store.placements = [bottle]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home' })]

  const first = drink(bottle)
  const second = drink(bottle)
  await release(first, second)

  expect(await first).toBe(true)
  expect(await second).toBe(false)
  expect(db.putMovements).toHaveBeenCalledTimes(1)
  expect(store.movements.filter((m) => m.kind === 'consume')).toHaveLength(1)
  expect(store.placements).toEqual([])
})

it('keeps a cellar when both are deleted behind a pending write', async () => {
  store.cellars = [cellar('a'), cellar('b', 1)]

  const rename = patchCellar('a', (c) => ({ ...c, name: 'Home' }))
  const first = removeCellar('a', null, 0)
  const second = removeCellar('b', null, 0)
  await release(rename, first, second)

  expect([await first, await second]).toEqual([true, false])
  expect(store.cellars.map((c) => c.id)).toEqual(['b'])
  expect(db.deleteCellar).toHaveBeenCalledTimes(1)
})

it('keeps a cellar approved as empty when bottles arrive before its deletion', async () => {
  store.cellars = [cellar('a'), cellar('b', 1)]

  const arrival = addMovements([mv({ id: 'm', quantity: 2, cellarId: 'b' })])
  const removed = removeCellar('b', null, 0)
  await release(arrival, removed)

  expect(await removed).toBe(false)
  expect(store.cellars.map((c) => c.id)).toEqual(['a', 'b'])
  expect(store.movements.map((m) => m.id)).toEqual(['m'])
  expect(db.deleteCellar).not.toHaveBeenCalled()
})

it('refuses to move bottles into a cellar deleted earlier in the queue', async () => {
  store.cellars = [cellar('a'), cellar('b', 1), cellar('c', 2)]
  store.movements = [mv({ id: 'm', quantity: 2, cellarId: 'c' })]

  const first = removeCellar('b', null, 0)
  const second = removeCellar('c', 'b', 2)
  await release(first, second)

  expect([await first, await second]).toEqual([true, false])
  expect(store.cellars.map((c) => c.id)).toEqual(['a', 'c'])
  expect(store.movements).toHaveLength(1)
})

it('restores a backup after the writes queued before it', async () => {
  const kept = place({ rackId: 'r', layer: 0, row: 2, column: 0 }, 'w1')
  const backup: db.Data = {
    wines: [makeWine()],
    tastings: [],
    cellars: [cellar('home')],
    movements: [mv({ id: 'b', quantity: 1, cellarId: 'home' })],
    racks: [rack],
    placements: [kept],
  }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  store.racks = [rack]
  store.movements = [mv({ id: 'a', quantity: 2, cellarId: 'home' })]

  const resize = updateRack({ ...rack, rows: 2 })
  const add = addMovements([mv({ id: 'c', quantity: 1, cellarId: 'home' })])
  const restored = restore(backup, [])
  await release(resize, add, restored)

  const order = (fn: unknown) => vi.mocked(fn as () => void).mock.invocationCallOrder[0]
  expect(order(db.replaceAll)).toBeGreaterThan(order(db.putMovements))
  expect(store.racks).toEqual([rack])
  expect(store.placements).toEqual([kept])
  expect(store.movements.map((m) => m.id)).toEqual(['b'])
})

it('drops the photo references a restored backup has no image for', async () => {
  const backup: db.Data = {
    wines: [makeWine({ photoIds: ['gone'] }), makeWine({ id: 'w2', photoIds: ['gone', 'kept'] })],
    tastings: [makeTasting({ sheet: { ...emptySheet(), photoIds: ['gone', 'kept'] } })],
    cellars: [cellar('home')],
    movements: [],
    racks: [],
    placements: [],
  }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  await release(restore(backup, [{ id: 'kept', blob: new Blob() }]))

  const [restored] = vi.mocked(db.replaceAll).mock.calls[0]
  expect(restored.wines.map((w) => w.photoIds)).toEqual([[], ['kept']])
  expect(restored.tastings[0].sheet?.photoIds).toEqual(['kept'])
})

it('restores a wine over the photo limit without storing the images it cut', async () => {
  const eight = ['1', '2', '3', '4', '5', '6', '7', '8']
  const backup: db.Data = { wines: [makeWine({ photoIds: eight })], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  const restored = restore(backup, eight.map((id) => ({ id, blob: new Blob() })))
  await release(restored)

  expect(await restored).toBe(2)
  const [data, photos] = vi.mocked(db.replaceAll).mock.calls[0]
  expect(data.wines[0].photoIds).toEqual(eight.slice(0, 6))
  expect(photos.map((p) => p.id)).toEqual(eight.slice(0, 6))
})

it('empties the last slot when two queued removals take both bottles', async () => {
  const bottle = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1')
  store.racks = [rack]
  store.placements = [bottle]
  store.movements = [mv({ id: 'a', quantity: 2, cellarId: 'home' })]

  const first = addMovements([mv({ id: 'x', kind: 'consume', cellarId: 'home' })])
  const second = addMovements([mv({ id: 'y', kind: 'consume', cellarId: 'home' })])
  await release(first, second)

  expect([await first, await second]).toEqual([true, true])
  expect(store.placements).toEqual([])
})

it('refuses an addition for a wine deleted earlier', async () => {
  store.wines = []
  const added = addMovements([mv({ cellarId: 'home' })])
  await release(added)
  expect(await added).toBe(false)
  expect(store.movements).toEqual([])
})

it('keeps the swapped-in bottle when its slot is emptied behind the swap', async () => {
  const a = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1')
  const b = place({ rackId: 'r', layer: 0, row: 0, column: 1 }, 'w2')
  store.racks = [rack]
  store.placements = [a, b]

  const swap = moveBottle(a, { rackId: 'r', layer: 0, row: 0, column: 1 })
  const out = unplace(a)
  await release(swap, out)

  expect([await swap, await out]).toEqual([true, false])
  expect(store.placements.map((p) => [p.id, p.wineId]).sort()).toEqual([
    [a.id, 'w2'],
    [b.id, 'w1'],
  ])
})

it('refuses a resize that would drop a bottle placed while it waited', async () => {
  store.racks = [rack]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home' })]

  const placed = placeBottle({ rackId: 'r', layer: 0, row: 2, column: 0 }, 'w1')
  const resize = updateRack({ ...rack, rows: 2 })
  await release(placed, resize)

  expect([await placed, await resize]).toEqual([true, false])
  expect(store.racks).toEqual([rack])
  expect(store.placements).toHaveLength(1)
})

it('marks wines as recent when edited, stocked or placed, not when the write is refused', async () => {
  store.wines = [makeWine({ id: 'a' }), makeWine({ id: 'b' }), makeWine({ id: 'c' }), makeWine({ id: 'd' })]
  store.racks = [rack]
  store.movements = [mv({ id: 'm0', wineId: 'c', quantity: 1, cellarId: 'home' })]
  recent.touches = {}

  const tasks = [
    patchWine('a', () => ({ name: 'A' })),
    addMovements([mv({ id: 'm1', wineId: 'b', cellarId: 'home' })]),
    placeBottle({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'c'),
    placeBottle({ rackId: 'r', layer: 0, row: 1, column: 0 }, 'd'),
  ]
  await release(...tasks)

  expect(Object.keys(recent.touches).sort()).toEqual(['a', 'b', 'c'])
})

it('marks wines as recent when bottles return to the waiting list or are added', async () => {
  const bottle = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'a')
  store.wines = ['a', 'b', 'c', 'd', 'e'].map((id) => makeWine({ id, name: id, producer: 'Domaine' }))
  store.cellars = [cellar('home'), cellar('cave', 1)]
  store.racks = [rack]
  store.placements = [bottle]
  store.movements = [
    mv({ id: 'm0', wineId: 'a', quantity: 1, cellarId: 'home' }),
    mv({ id: 'm1', wineId: 'b', quantity: 1, cellarId: 'home' }),
    mv({ id: 'm2', wineId: 'c', quantity: 1, cellarId: 'cave' }),
  ]
  recent.touches = {}
  const parsed = parseImport('name,producer,vintage,quantity,cellar\ne,Domaine,2020,2,home\n', 2026)
  if (!parsed.ok) throw new Error(parsed.error)

  const tasks = [
    unplace(bottle),
    removeMovement('m1'),
    removeCellar('cave', 'home', 1),
    addToWine('d', [], null, [mv({ id: 'm3', wineId: 'd', cellarId: 'home' })], storeGeneration()),
    applyImport(parsed.rows, { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() }),
  ]
  await release(...tasks)

  expect(store.movements.filter((m) => m.wineId === 'e')).toHaveLength(1)
  expect(Object.keys(recent.touches).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
})

it('marks wines as recent when a smaller rack drops their bottles', async () => {
  const kept = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'a')
  const dropped = place({ rackId: 'r', layer: 0, row: 2, column: 0 }, 'b')
  store.racks = [rack]
  store.placements = [kept, dropped]
  recent.touches = {}

  const resize = updateRack({ ...rack, rows: 2 }, [dropped.id])
  await release(resize)

  expect(await resize).toBe(true)
  expect(store.placements).toEqual([kept])
  expect(Object.keys(recent.touches)).toEqual(['b'])
})

it('marks wines as recent when their rack is deleted', async () => {
  const other: Rack = { ...rack, id: 'o', position: 1 }
  store.racks = [rack, other]
  store.placements = [place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'a'), place({ rackId: 'o', layer: 0, row: 0, column: 0 }, 'b')]
  recent.touches = {}

  await release(removeRack('r'))

  expect(store.placements.map((p) => p.wineId)).toEqual(['b'])
  expect(Object.keys(recent.touches)).toEqual(['a'])
})

it('does not mark wines whose bottles leave the stock with their cellar', async () => {
  store.cellars = [cellar('home'), cellar('cave', 1)]
  store.movements = [mv({ id: 'm0', wineId: 'w1', quantity: 1, cellarId: 'cave' })]
  recent.touches = {}

  await release(removeCellar('cave', null, 1))

  expect(recent.touches).toEqual({})
})

it('adds to the wines of an import already committed instead of duplicating them', async () => {
  store.wines = []
  const parsed = parseImport('name,producer,quantity,cellar\nClos,Dom,2,Cave\n', 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  const ctx = { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() }

  const first = applyImport(parsed.rows, ctx)
  const second = applyImport(parsed.rows, ctx)
  await release(first, second)

  expect((await second).matches).toEqual([{ kind: 'existing', wineId: store.wines[0].id }])
  expect(store.wines).toHaveLength(1)
  expect(store.cellars.map((c) => c.name)).toEqual(['home', 'Cave'])
  expect(store.movements).toHaveLength(2)
})

it('stores the code an import gives to an uncoded wine', async () => {
  store.wines = [makeWine({ id: 'old', name: 'Chablis', producer: 'Dauvissat', vintage: 2019, lwin: null })]
  const ctx = { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() }
  const rows = (lwin: string) => {
    const parsed = parseImport(`name,producer,vintage,lwin,quantity\nChablis,Dauvissat,2019,${lwin},1`, 2026)
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.rows
  }

  const first = applyImport(rows('1066553'), ctx)
  const second = applyImport(rows('1066540'), ctx)
  await release(first, second)

  expect(store.wines.map((w) => [w.id === 'old', w.lwin])).toEqual([
    [true, '1066553'],
    [false, '1066540'],
  ])
  expect(vi.mocked(db.putImport).mock.calls.at(-2)?.[0].wines).toEqual([store.wines[0]])
})

it('stores the site an import gives to a wine without one', async () => {
  store.wines = [makeWine({ id: 'old', name: 'Pommard 1er Cru', producer: 'Domaine X', vintage: 2018 })]
  const ctx = { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() }
  const rows = (site: string) => {
    const parsed = parseImport(`name,producer,vintage,site,quantity\nPommard 1er Cru,Domaine X,2018,${site},1`, 2026)
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.rows
  }

  const first = applyImport(rows('Les Rugiens'), ctx)
  const second = applyImport(rows('Les Epenots'), ctx)
  await release(first, second)

  expect(store.wines.map((w) => [w.id === 'old', w.site])).toEqual([
    [true, 'Les Rugiens'],
    [false, 'Les Epenots'],
  ])
  expect(vi.mocked(db.putImport).mock.calls.at(-2)?.[0].wines).toEqual([store.wines[0]])
})

it('keeps every field of overlapping wine edits', async () => {
  const aging = patchWine('w1', () => ({ drinkFrom: 2028, drinkUntil: 2040 }))
  const value = patchWine('w1', (w) => ({ value: 30, valueHistory: [...w.valueHistory, { date: '2026-01-01', value: 30 }] }))
  const wished = patchWine('w1', (w) => ({ wished: !w.wished }))
  await release(aging, value, wished)

  expect(store.wines[0]).toMatchObject({ drinkFrom: 2028, drinkUntil: 2040, value: 30, valueHistory: [{ date: '2026-01-01', value: 30 }], wished: true })
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[0]).toEqual(store.wines[0])
})

it('fills wines on the edits before it without marking them recent', async () => {
  store.wines = [makeWine({ id: 'a', lwin: '1' }), makeWine({ id: 'b' })]
  recent.touches = {}
  const edit = patchWine('a', () => ({ site: 'Typed' }))
  const filled = fillWines((w) => (w.lwin ? { site: w.site || 'Les Clos', designation: 'AOP' } : null))
  await release(edit, filled)

  expect(await filled).toBe(1)
  expect(store.wines.map((w) => [w.site, w.designation])).toEqual([
    ['Typed', 'AOP'],
    ['', ''],
  ])
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[0]).toEqual(store.wines[0])
  expect(Object.keys(recent.touches)).toEqual(['a'])
})

it('drops the share of a grape an edit removed', async () => {
  store.wines = [makeWine({ grapes: ['Merlot', 'Malbec'], grapeShares: { Merlot: 60, Malbec: 40 } })]
  const edited = patchWine('w1', () => ({ grapes: ['Merlot'] }))
  await release(edited)

  expect(store.wines[0].grapeShares).toEqual({ Merlot: 60 })
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[0]).toEqual(store.wines[0])
})

it('drops a capture whose photo was still processing when a backup was restored', async () => {
  const backup: db.Data = { wines: [makeWine({ id: 'old' })], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  let processed!: (blob: Blob) => void
  const processing = new Promise<Blob>((resolve) => (processed = resolve))

  const capture = (async () => {
    const since = storeGeneration()
    const blob = await processing
    const wine = makeWine({ id: 'new', photoIds: ['p'] })
    return addWine(wine, [{ id: 'p', blob }], [mv({ wineId: 'new', cellarId: 'home' })], since)
  })()
  const restored = restore(backup, [])
  await release(restored)
  processed(new Blob())
  await release(capture)

  expect(await capture).toBe(false)
  expect(db.putWine).not.toHaveBeenCalled()
  expect(db.putMovements).not.toHaveBeenCalled()
  expect(store.wines.map((w) => w.id)).toEqual(['old'])
})

it('keeps a wine and its tastings deleted while an edit waited', async () => {
  const wine = makeWine()
  const removed = removeWine(wine.id)
  const edited = patchWine(wine.id, () => ({ name: 'Renamed' }))
  const tasted = saveTasting({ id: 't', wineId: wine.id, date: '2026-01-01', rating: 4, notes: '' }, { since: storeGeneration() })
  await release(removed, edited, tasted)

  expect([await edited, await tasted]).toEqual(['stale', false])
  expect(db.putWine).not.toHaveBeenCalled()
  expect(db.putTasting).not.toHaveBeenCalled()
  expect(store.wines).toEqual([])
  expect(store.tastings).toEqual([])
})

it('exports the image of every photo its wines reference while a capture saves', async () => {
  const data: db.Data = { wines: [makeWine({ photoIds: ['p1'] })], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.snapshot).mockResolvedValue({ data, photos: [{ id: 'p1', blob: new Blob() }] })
  store.wines = structuredClone(data.wines)
  let encoded!: () => void
  const encoding = new Promise<string>((resolve) => (encoded = () => resolve('data')))

  const snapshot = await backupSnapshot()
  const json = encodeBackup(snapshot.data, snapshot.photos, () => encoding, '')
  const added = addWine(makeWine({ id: 'w2', photoIds: ['p2'] }), [{ id: 'p2', blob: new Blob() }], [], storeGeneration())
  await release(added)
  encoded()

  const backup = parseBackup(await json)
  const images = new Set(backup?.photos.map((p) => p.id))
  expect(store.wines.map((w) => w.photoIds)).toEqual([['p1'], ['p2']])
  expect(backup?.wines.map((w) => w.photoIds)).toEqual([['p1']])
  expect(backup?.wines.filter((w) => w.photoIds.some((id) => !images.has(id)))).toEqual([])
})

it('keeps nothing of a capture whose cellar was deleted while it waited', async () => {
  store.cellars = [cellar('home'), cellar('cave', 1)]
  const removed = removeCellar('cave', null, 0)
  const added = addWine(makeWine({ id: 'new', photoIds: ['p'] }), [{ id: 'p', blob: new Blob() }], [mv({ wineId: 'new', cellarId: 'cave', quantity: 2 })], storeGeneration())
  await release(removed, added)

  expect(await added).toBe(false)
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines.map((w) => w.id)).toEqual(['w1'])
  expect(store.movements).toEqual([])
})

/** Adds bottles to a duplicate once its photo, held until the test releases it, is processed. */
function addToDuplicate(quantity: number) {
  let processed!: (blob: Blob) => void
  const processing = new Promise<Blob>((resolve) => (processed = resolve))
  const added = (async () => {
    const since = storeGeneration()
    const blob = await processing
    return addToWine('w1', [{ id: 'p', blob }], null, [mv({ id: 'm', wineId: 'w1', cellarId: 'home', quantity })], since)
  })()
  return { added, processed: () => processed(new Blob()) }
}

it('keeps edits made to a duplicate while its photo was processing', async () => {
  const { added, processed } = addToDuplicate(2)
  const edited = patchWine('w1', () => ({ name: 'Renamed', wished: true }))
  await release(edited)
  processed()
  await release(added)

  expect((await added)?.wine).toMatchObject({ name: 'Renamed', wished: true, photoIds: ['p'] })
  expect(store.wines).toEqual([expect.objectContaining({ name: 'Renamed', wished: true, photoIds: ['p'] })])
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[0]).toEqual(store.wines[0])
  expect(store.movements.map((m) => m.id)).toEqual(['m'])
})

it('keeps a duplicate deleted while its photo was processing', async () => {
  const { added, processed } = addToDuplicate(2)
  await release(removeWine('w1'))
  processed()
  await release(added)

  expect(await added).toBeNull()
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines).toEqual([])
  expect(store.movements).toEqual([])
})

it('deletes the photo a duplicate gained while its deletion waited', async () => {
  const added = addToWine('w1', [{ id: 'p', blob: new Blob() }], null, [], storeGeneration())
  const removed = removeWine('w1')
  await release(added, removed)

  expect(vi.mocked(db.deleteWine).mock.calls[0][0].photoIds).toEqual(['p'])
  expect(store.wines).toEqual([])
})

it('drops bottles added to a duplicate when a backup was restored meanwhile', async () => {
  const backup: db.Data = { wines: [makeWine()], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  const { added, processed } = addToDuplicate(2)
  await release(restore(backup, []))
  processed()
  await release(added)

  expect(await added).toBeNull()
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.movements).toEqual([])
})

it('appends the photo of a capture after the photos a duplicate gained meanwhile', async () => {
  const { added, processed } = addToDuplicate(1)
  await release(patchWine('w1', () => ({ photoIds: ['mine'] })))
  processed()
  await release(added)

  expect(await added).toMatchObject({ wine: { photoIds: ['mine', 'p'] }, dropped: 0 })
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[1]).toEqual([expect.objectContaining({ id: 'p' })])
  expect(store.movements.map((m) => m.id)).toEqual(['m'])
})

it('gives an uncoded duplicate the code of the capture added to it', async () => {
  store.wines = [makeWine({ lwin: null }), makeWine({ id: 'w2', lwin: '1066553' })]
  const coded = addToWine('w1', [], makeWine({ lwin: '1066540' }), [], storeGeneration())
  const kept = addToWine('w2', [], makeWine({ lwin: '1066540' }), [], storeGeneration())
  await release(coded, kept)

  expect(await kept).toBeNull()
  expect(store.wines.map((w) => w.lwin)).toEqual(['1066540', '1066553'])
  expect(vi.mocked(db.putWine).mock.calls.map(([w]) => [w.id, w.lwin])).toEqual([['w1', '1066540']])
})

it('gives a duplicate without a site the site of the capture added to it', async () => {
  store.wines = [makeWine({ site: '' }), makeWine({ id: 'w2', site: 'Les Epenots' })]
  const sited = addToWine('w1', [], makeWine({ site: ' Les Rugiens ' }), [], storeGeneration())
  const kept = addToWine('w2', [], makeWine({ site: 'Les Rugiens' }), [], storeGeneration())
  await release(sited, kept)

  expect(await kept).toBeNull()
  expect(store.wines.map((w) => w.site)).toEqual(['Les Rugiens', 'Les Epenots'])
  expect(vi.mocked(db.putWine).mock.calls.map(([w]) => [w.id, w.site])).toEqual([['w1', 'Les Rugiens']])
})

it('adds nothing to a duplicate an earlier import gave another code', async () => {
  store.wines = [makeWine({ lwin: null })]
  const parsed = parseImport('name,producer,vintage,lwin\nWine,Producer,2020,1066553\n', 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  const imported = applyImport(parsed.rows, { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() })
  const added = addToWine('w1', [], makeWine({ lwin: '1066540' }), [mv({ id: 'm', wineId: 'w1', cellarId: 'home', quantity: 2 })], storeGeneration())
  await release(imported, added)

  expect(await added).toBeNull()
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines.map((w) => w.lwin)).toEqual(['1066553'])
  expect(store.movements.map((m) => m.id)).not.toContain('m')
})

it('keeps nothing of a capture whose write fails', async () => {
  vi.mocked(db.putWine).mockRejectedValueOnce(new Error('quota'))
  const additions = [mv({ wineId: 'new', cellarId: 'home', quantity: 2 })]
  const added = addWine(makeWine({ id: 'new' }), [], additions, storeGeneration())

  expect(await added).toBe(false)
  expect(vi.mocked(db.putWine).mock.calls[0][2]).toEqual(additions)
  expect(store.wines.map((w) => w.id)).toEqual(['w1'])
  expect(store.movements).toEqual([])
})

it('refuses to delete an addition whose bottles were drunk', async () => {
  store.movements = [mv({ id: 'a', quantity: 2, cellarId: 'home' }), mv({ id: 'c', kind: 'consume', quantity: 2, cellarId: 'home' })]
  const removed = removeMovement('a')
  await release(removed)

  expect(await removed).toBe('unbalanced')
  expect(db.deleteMovement).not.toHaveBeenCalled()
  expect(store.movements).toHaveLength(2)
})

it('refuses to delete a transfer whose bottles were drunk at its destination', async () => {
  store.cellars = [cellar('home'), cellar('cave', 1)]
  store.movements = [
    mv({ id: 'a', quantity: 2, cellarId: 'home' }),
    mv({ id: 't', kind: 'transfer', quantity: 2, cellarId: 'home', toCellarId: 'cave' }),
    mv({ id: 'c', kind: 'consume', quantity: 1, cellarId: 'cave' }),
  ]
  const removed = removeMovement('t')
  await release(removed)

  expect(await removed).toBe('unbalanced')
  expect(store.movements).toHaveLength(3)
})

it('refuses to return bottles to a deleted cellar', async () => {
  store.cellars = [cellar('home'), cellar('cave', 1)]
  store.movements = [mv({ id: 'a', quantity: 2, cellarId: 'cave' })]
  const deleted = removeCellar('cave', 'home', 2)
  await release(deleted)
  const transfer = store.movements.find((m) => m.kind === 'transfer')!

  const removed = removeMovement(transfer.id)
  await release(removed)

  expect(await removed).toBe('unbalanced')
  expect(store.movements).toContainEqual(transfer)
})

it('keeps a tasting deleted while an edit of it waited', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '', sheet: { ...emptySheet(), photoIds: ['p1'] } }
  store.tastings = [tasting]
  const since = storeGeneration()

  const removed = removeTasting(tasting)
  const edited = saveTasting({ ...tasting, notes: 'Edited' }, { since, edit: true })
  await release(removed, edited)

  expect(await edited).toBe(false)
  expect(db.putTasting).not.toHaveBeenCalled()
  expect(store.tastings).toEqual([])
})

it('replaces a cropped tasting photo in place and deletes the old one', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '', sheet: { ...emptySheet(), photoIds: ['p1', 'p2'] } }
  store.tastings = [tasting]
  const cropped = { id: 'c1', blob: new Blob(['crop']) }

  const replaced = replaceTastingPhoto('t', 'p1', cropped)
  await release(replaced)

  expect(await replaced).toBe(true)
  expect(vi.mocked(db.putTasting).mock.calls[0].slice(1)).toEqual([[cropped], ['p1']])
  expect(store.tastings[0].sheet?.photoIds).toEqual(['c1', 'p2'])
})

it('drops a tasting crop whose photo was removed meanwhile', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '', sheet: { ...emptySheet(), photoIds: ['p1'] } }
  store.tastings = [tasting]
  const edited = saveTasting({ ...tasting, sheet: { ...tasting.sheet, photoIds: [] } }, { since: storeGeneration(), edit: true, replaces: ['p1'] })
  const replaced = replaceTastingPhoto('t', 'p1', { id: 'c1', blob: new Blob(['crop']) })
  await release(edited, replaced)

  expect(await replaced).toBe(false)
  expect(db.putTasting).toHaveBeenCalledTimes(1)
  expect(store.tastings[0].sheet?.photoIds).toEqual([])
})

it('drops a tasting edit whose photos were cropped meanwhile', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '', sheet: { ...emptySheet(), photoIds: ['p1'] } }
  store.tastings = [tasting]
  const replaced = replaceTastingPhoto('t', 'p1', { id: 'c1', blob: new Blob(['crop']) })
  const edited = saveTasting({ ...tasting, notes: 'Edited' }, { since: storeGeneration(), edit: true, replaces: ['p1'] })
  await release(replaced, edited)

  expect(await edited).toBe(false)
  expect(db.putTasting).toHaveBeenCalledTimes(1)
  expect(store.tastings[0].sheet?.photoIds).toEqual(['c1'])
})

it('drops a tasting crop started before a restore', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '', sheet: { ...emptySheet(), photoIds: ['p1'] } }
  const backup: db.Data = { wines: [makeWine()], tastings: [tasting], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  store.tastings = [tasting]
  const since = storeGeneration()

  const restored = restore(backup, [{ id: 'p1', blob: new Blob() }])
  const replaced = replaceTastingPhoto('t', 'p1', { id: 'c1', blob: new Blob(['crop']) }, since)
  await release(restored, replaced)

  expect(await replaced).toBe(false)
  expect(db.putTasting).not.toHaveBeenCalled()
  expect(store.tastings[0].sheet?.photoIds).toEqual(['p1'])
})

it('drops a tasting edit started before a restore', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '' }
  const backup: db.Data = { wines: [makeWine()], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  store.tastings = [tasting]
  const since = storeGeneration()

  const restored = restore(backup, [])
  const edited = saveTasting({ ...tasting, notes: 'Edited' }, { since, edit: true })
  await release(restored, edited)

  expect(await edited).toBe(false)
  expect(db.putTasting).not.toHaveBeenCalled()
  expect(store.tastings).toEqual([])
})

it('refuses saves from editors opened during a slow restore', async () => {
  const tasting = { id: 't', wineId: 'w1', date: '2026-01-01', rating: 4, notes: '' }
  const backup: db.Data = { wines: [makeWine({ name: 'Restored' })], tastings: [tasting], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  store.tastings = [tasting]

  const restored = restore(backup, [])
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  expect(store.restoring).toBe(true)
  const since = storeGeneration()
  pending[0]()
  await restored

  expect(store.restoring).toBe(false)
  const edited = saveTasting({ ...tasting, notes: 'Stale' }, { since, edit: true })
  const renamed = patchWine('w1', () => ({ name: 'Stale' }), since)
  await release(edited, renamed)

  expect([await edited, await renamed]).toEqual([false, 'stale'])
  expect(db.putTasting).not.toHaveBeenCalled()
  expect(db.putWine).not.toHaveBeenCalled()
  expect(store.wines[0].name).toBe('Restored')
  expect(store.tastings).toEqual([tasting])
})

it('keeps a value corrected back while the first change waited', async () => {
  store.wines = [makeWine({ value: 10 })]
  const raised = setWineValue('w1', 20, '2026-01-01')
  const corrected = setWineValue('w1', 10, '2026-01-01')
  await release(raised, corrected)

  expect(store.wines[0]).toMatchObject({ value: 10, valueHistory: [{ date: '2026-01-01', value: 10 }] })
  expect(vi.mocked(db.putWine).mock.calls.at(-1)?.[0]).toEqual(store.wines[0])
})

it('gives movements stored before purchase places an empty place', async () => {
  const { place: _, ...older } = mv({ id: 'old', quantity: 1, cellarId: 'home' })
  const data = { wines: [makeWine()], tastings: [], cellars: [cellar('home')], movements: [older], racks: [], placements: [] } as unknown as db.Data
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(data))
  vi.mocked(db.snapshot).mockResolvedValue({ data: structuredClone(data), photos: [] })

  await release(restore(data, []))
  const snapshot = await backupSnapshot()

  expect(store.movements).toEqual([mv({ id: 'old', quantity: 1, cellarId: 'home' })])
  expect(snapshot.data.movements).toEqual([mv({ id: 'old', quantity: 1, cellarId: 'home' })])
})

it('replaces a wine photo with an edit in one write', async () => {
  store.wines = [makeWine({ photoIds: ['old', 'back'] })]
  const photo = { id: 'new', blob: new Blob() }
  const saved = patchWine('w1', () => ({ name: 'Renamed' }), storeGeneration(), { photoIds: ['back', 'new'], added: [photo], replaces: ['old', 'back'] })
  await release(saved)

  expect(await saved).toBe('saved')
  expect(vi.mocked(db.putWine).mock.calls).toEqual([[store.wines[0], [photo], [], ['old']]])
  expect(store.wines[0]).toMatchObject({ name: 'Renamed', photoIds: ['back', 'new'] })
})

it('removes a wine photo', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  await release(patchWine('w1', () => ({}), storeGeneration(), { photoIds: [], added: [], replaces: ['old'] }))

  expect(vi.mocked(db.putWine).mock.calls).toEqual([[store.wines[0], [], [], ['old']]])
  expect(store.wines[0].photoIds).toEqual([])
})

it('refuses a photo change once the wine gained another photo', async () => {
  const added = addToWine('w1', [{ id: 'dup', blob: new Blob() }], null, [], storeGeneration())
  const changed = patchWine('w1', () => ({}), storeGeneration(), { photoIds: [], added: [], replaces: [] })
  await release(added, changed)

  expect(await changed).toBe('stale')
  expect(db.putWine).toHaveBeenCalledTimes(1)
  expect(store.wines[0].photoIds).toEqual(['dup'])
})

it('refuses a photo change once the photos were reordered', async () => {
  store.wines = [makeWine({ photoIds: ['a', 'b'] })]
  const changed = patchWine('w1', () => ({}), storeGeneration(), { photoIds: ['a'], added: [], replaces: ['b', 'a'] })
  await release(changed)

  expect(await changed).toBe('stale')
  expect(db.putWine).not.toHaveBeenCalled()
})

it('adds photos to a wine only as far as they fit', async () => {
  store.wines = [makeWine({ photoIds: ['1', '2', '3', '4', '5'] })]
  const photos = ['a', 'b'].map((id) => ({ id, blob: new Blob() }))
  const added = addToWine('w1', photos, null, [], storeGeneration())
  await release(added)

  expect(await added).toMatchObject({ wine: { photoIds: ['1', '2', '3', '4', '5', 'a'] }, dropped: 1 })
  expect(vi.mocked(db.putWine).mock.calls[0][1]).toEqual([photos[0]])
})

it('reports the photos a full wine could not take', async () => {
  const six = ['1', '2', '3', '4', '5', '6']
  store.wines = [makeWine({ photoIds: six })]
  const photos = ['a', 'b'].map((id) => ({ id, blob: new Blob() }))
  const added = addToWine('w1', photos, null, [mv({ id: 'm', wineId: 'w1', cellarId: 'home' })], storeGeneration())
  await release(added)

  expect(await added).toMatchObject({ wine: { photoIds: six }, dropped: 2 })
  expect(vi.mocked(db.putWine).mock.calls[0][1]).toEqual([])
  expect(store.movements.map((m) => m.id)).toEqual(['m'])
})

it('keeps the wine and its photo when an edit with a picture fails to write', async () => {
  store.wines = [makeWine({ photoIds: ['old'] })]
  const error = new DOMException('full', 'QuotaExceededError')
  vi.mocked(db.putWine).mockRejectedValueOnce(error)
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

  expect(await patchWine('w1', () => ({ name: 'Renamed' }), storeGeneration(), { photoIds: ['new'], added: [{ id: 'new', blob: new Blob() }], replaces: ['old'] })).toBe('failed')
  expect(store.wines[0]).toMatchObject({ name: makeWine().name, photoIds: ['old'] })
  expect(logged).toHaveBeenCalledWith(expect.any(String), error)
  logged.mockRestore()
})

it('clears store.blocked once db.loadAll resolves after being blocked', async () => {
  let finish!: (data: db.Data) => void
  vi.mocked(db.loadAll).mockImplementationOnce((onblocked) => {
    onblocked?.()
    return new Promise((resolve) => (finish = resolve))
  })
  const loading = initStore()
  await vi.waitFor(() => expect(store.blocked).toBe(true))
  finish({ wines: [], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] })
  await loading
  expect(store.blocked).toBe(false)
})

it('marks a wine as recent on a same-cellar moveBottle', async () => {
  const from = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1')
  store.racks = [rack]
  store.placements = [from]
  recent.touches = {}

  const moved = moveBottle(from, { rackId: 'r', layer: 0, row: 1, column: 1 })
  await release(moved)

  expect(await moved).toBe(true)
  expect(Object.keys(recent.touches)).toEqual(['w1'])
})

it('drops writes called with a stale since after a restore', async () => {
  const backup: db.Data = { wines: [makeWine({ id: 'w1', name: 'Restored' })], tastings: [], cellars: [cellar('home')], movements: [], racks: [rack], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  const stale = storeGeneration()
  await release(restore(backup, []))

  expect(await addMovements([mv({ id: 'm', cellarId: 'home' })], [], stale)).toBe(false)
  expect(await placeBottle({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1', stale)).toBe(false)
  expect(await removeMovement('m', [], stale)).toBe('stale')
  await removeWine('w1', stale)
  expect(store.wines.map((w) => w.id)).toEqual(['w1'])
  expect(db.deleteWine).not.toHaveBeenCalled()
})

describe('tasted-only wines', () => {
  const isTastedOnly = (id: string) => tastedOnly(currentStock(), store.tastings).has(id)

  it('adds a wine with its tasting and no stock', async () => {
    const wine = makeWine({ id: 'new' })
    const tasting = makeTasting({ id: 't', wineId: 'new' })
    const photo = { id: 'p', blob: new Blob() }
    const added = addTastedWine(wine, tasting, [photo], storeGeneration())
    await release(added)

    expect(await added).toBe(true)
    expect(vi.mocked(db.putWineTasting).mock.calls[0]).toEqual([wine, tasting, [photo]])
    expect(store.wines.map((w) => w.id)).toEqual(['w1', 'new'])
    expect(store.tastings).toEqual([tasting])
    expect(currentStock().has('new')).toBe(false)
    expect(isTastedOnly('new')).toBe(true)
  })

  it('writes nothing after a restore', async () => {
    const backup: db.Data = { wines: [makeWine()], tastings: [], cellars: [cellar('home')], movements: [], racks: [], placements: [] }
    vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
    const stale = storeGeneration()
    await release(restore(backup, []))

    expect(await addTastedWine(makeWine({ id: 'new' }), makeTasting({ wineId: 'new' }), [], stale)).toBe(false)
    expect(db.putWineTasting).not.toHaveBeenCalled()
    expect(store.wines.map((w) => w.id)).toEqual(['w1'])
    expect(store.tastings).toEqual([])
  })

  it('keeps nothing when the write fails', async () => {
    vi.mocked(db.putWineTasting).mockRejectedValueOnce(new Error('quota'))
    expect(await addTastedWine(makeWine({ id: 'new' }), makeTasting({ wineId: 'new' }), [], storeGeneration())).toBe(false)
    expect(store.wines.map((w) => w.id)).toEqual(['w1'])
    expect(store.tastings).toEqual([])
  })

  it('adds a tasting to a stocked wine without touching its stock', async () => {
    store.movements = [mv({ id: 'a', quantity: 2, cellarId: 'home' })]
    const since = storeGeneration()
    const wine = addToWine('w1', [], null, [], since)
    await release(wine)
    expect((await wine)?.wine).toEqual(store.wines[0])
    const saved = saveTasting(makeTasting(), { since })
    await release(saved)

    expect(await saved).toBe(true)
    expect(db.putWine).not.toHaveBeenCalled()
    expect(store.tastings).toHaveLength(1)
    expect(store.movements.map((m) => m.id)).toEqual(['a'])
    expect(isTastedOnly('w1')).toBe(false)
  })

  it('turns a tasted-only wine into a listed one when its only tasting goes', async () => {
    store.tastings = [makeTasting()]
    expect(isTastedOnly('w1')).toBe(true)
    await release(removeTasting(store.tastings[0]))

    expect(store.wines.map((w) => w.id)).toEqual(['w1'])
    expect(isTastedOnly('w1')).toBe(false)
  })

  it('deletes a tasted-only wine with its tasting', async () => {
    store.tastings = [makeTasting({ sheet: { ...emptySheet(), photoIds: ['p'] } })]
    await release(removeWine('w1'))

    expect(vi.mocked(db.deleteWine).mock.calls[0][0].id).toBe('w1')
    expect(store.wines).toEqual([])
    expect(store.tastings).toEqual([])
  })
})

describe('photo text', () => {
  const blob = new Blob(['jpeg'])
  const stored = (id: string, text?: string) => ({ id, blob, ...(text === undefined ? {} : { text }) })

  beforeEach(() => {
    store.wines = [makeWine({ id: 'w1', photoIds: ['a', 'b', 'c'] })]
    vi.mocked(db.getPhoto).mockReset().mockImplementation(async (id) => ({ a: stored('a'), b: stored('b', 'typed'), c: stored('c', '') })[id])
  })

  it('saves texts on the stored photos, replacing what they had', async () => {
    const saved = savePhotoTexts({ a: 'MUSAR', b: 'Bekaa', gone: 'x' })
    await release(saved)

    expect(await saved).toBe(true)
    expect(db.putPhotos).toHaveBeenCalledWith([stored('a', 'MUSAR'), stored('b', 'Bekaa')])
  })

  it('fills only the photos not read yet', async () => {
    const saved = savePhotoTexts({ a: 'MUSAR', b: 'read', c: 'read' }, { fill: true })
    await release(saved)

    expect(db.putPhotos).toHaveBeenCalledWith([stored('a', 'MUSAR')])
  })

  it('counts the saves that change a photo', async () => {
    const before = photoTextRevision()
    await release(savePhotoTexts({ b: 'read' }, { fill: true }))
    expect(photoTextRevision()).toBe(before)

    await release(savePhotoTexts({ a: 'MUSAR' }))
    expect(photoTextRevision()).toBe(before + 1)
  })

  it('writes nothing after a restore', async () => {
    const since = storeGeneration() - 1
    expect(await savePhotoTexts({ a: 'MUSAR' }, { since })).toBe(false)
    expect(db.putPhotos).not.toHaveBeenCalled()
  })

  it('reports a failed write', async () => {
    vi.mocked(db.putPhotos).mockRejectedValueOnce(new Error('quota'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    expect(await savePhotoTexts({ a: 'MUSAR' })).toBe(false)
  })

  it('keeps the text when a thumbnail is saved', async () => {
    const thumb = new Blob(['thumb'])
    const saved = saveThumb({ id: 'b', blob, thumb }, storeGeneration())
    await release(saved)

    expect(db.putPhotos).toHaveBeenCalledWith([{ ...stored('b', 'typed'), thumb }])
  })
})

it('copies a bottle into empty slots, adding them to the stock', async () => {
  const bottle = place({ rackId: 'r', layer: 0, row: 0, column: 0 }, 'w1')
  store.racks = [rack]
  store.placements = [bottle]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home', unitPrice: 20, place: 'Lavinia' })]
  const slots = [{ rackId: 'r', layer: 0, row: 1, column: 0 }, { rackId: 'r', layer: 0, row: 2, column: 1 }]

  const copied = copyBottle('w1', slots)
  await release(copied)

  expect(await copied).toBe(true)
  expect(db.putMovements).toHaveBeenCalledTimes(1)
  expect(currentStock().get('w1')?.get('home')).toBe(3)
  expect(store.movements[1]).toMatchObject({ kind: 'add', quantity: 2, cellarId: 'home', unitPrice: 20, place: 'Lavinia' })
  expect(store.placements.map((p) => p.id).sort()).toEqual(['r/0/0/0', 'r/0/1/0', 'r/0/2/1'])
})

it('copies nothing when a chosen slot was filled meanwhile', async () => {
  store.racks = [rack]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home' })]
  const slots = [{ rackId: 'r', layer: 0, row: 1, column: 0 }, { rackId: 'r', layer: 0, row: 2, column: 1 }]

  const placed = placeBottle(slots[1], 'w1')
  const copied = copyBottle('w1', slots)
  await release(placed, copied)

  expect([await placed, await copied]).toEqual([true, false])
  expect(db.putMovements).not.toHaveBeenCalled()
  expect(store.movements).toHaveLength(1)
  expect(store.placements).toHaveLength(1)
})

it('copies nothing when another tab filled a chosen slot', async () => {
  store.racks = [rack]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home' })]
  vi.mocked(db.putMovements).mockRejectedValueOnce(new db.SlotTaken())

  const copied = copyBottle('w1', [{ rackId: 'r', layer: 0, row: 1, column: 0 }])

  expect(await copied).toBe(false)
  expect(vi.mocked(db.putMovements).mock.calls[0][3]).toBe(true)
  expect(store.movements).toHaveLength(1)
  expect(store.placements).toEqual([])
})

it('copies nothing after a restore queued before it', async () => {
  const backup: db.Data = { wines: [makeWine()], tastings: [], cellars: [cellar('home')], movements: [mv({ id: 'a', quantity: 1, cellarId: 'home' })], racks: [rack], placements: [] }
  vi.mocked(db.loadAll).mockResolvedValue(structuredClone(backup))
  store.racks = [rack]
  store.movements = [mv({ id: 'a', quantity: 1, cellarId: 'home' })]

  const restored = restore(backup, [])
  const copied = copyBottle('w1', [{ rackId: 'r', layer: 0, row: 1, column: 0 }])
  await release(restored, copied)

  expect(await copied).toBe(false)
  expect(db.putMovements).not.toHaveBeenCalled()
  expect(store.placements).toEqual([])
})
