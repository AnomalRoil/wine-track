import * as db from './db'
import { defaultCellar, normalizeCellar, normalizeMovement, normalizeWine } from './migrate'
import { canRecord, canRemoveCellar, cellarBottles, computeStock, emptyCellar, withinStock } from './stock'
import { today } from './due'
import { cleanShares } from './grapes'
import { planImport, type ImportPlan, type ImportRow, type PlanContext } from './csvImport'
import { touchWines } from './recent.svelte'
import { approvedDrops, canPlace, cellarLosing, freedSlots, holds, outside, place, planMove, stalePlacements, type Slot } from './racks'
import { serial } from './serial'
import { normalizeTasting } from './tasting'
import type { Cellar, Movement, Photo, Placement, Rack, Tasting, Wine } from './types'

export const store = $state({
  wines: [] as Wine[],
  tastings: [] as Tasting[],
  cellars: [] as Cellar[],
  movements: [] as Movement[],
  racks: [] as Rack[],
  placements: [] as Placement[],
  loaded: false,
  /** A backup is replacing the data; editors stay closed and cannot save until it is done. */
  restoring: false,
  /** Another tab holds an older database version and keeps it from upgrading. */
  blocked: false,
})

const stock = $derived(computeStock(store.movements))

/**
 * Runs every write in turn. Each write rechecks its
 * preconditions against the state the previous ones committed, whichever view or
 * screen started it, and does nothing when they no longer hold.
 */
const writes = serial()

/** Counts restore boundaries, so a save started before or during a restore drops its later steps. */
let generation = 0

/** The current restore count, to pass to a save that has to wait for something first. */
export function storeGeneration(): number {
  return generation
}

/** Current bottles per cellar per wine, recomputed when movements change. */
export function currentStock() {
  return stock
}

export function sortedCellars(): Cellar[] {
  return [...store.cellars].sort((a, b) => a.position - b.position)
}

export function initStore(): Promise<void> {
  return writes(load)
}

/**
 * Replaces all data with a backup once the pending writes are done. Wines and tastings
 * lose the photo references the backup has no image for.
 */
export function restore(data: db.Data, photos: Photo[]): Promise<void> {
  return writes(async () => {
    store.restoring = true
    generation++
    try {
      const images = new Set(photos.map((p) => p.id))
      const wines = data.wines.map((w) => (w.photoId && !images.has(w.photoId) ? { ...w, photoId: null } : w))
      const tastings = data.tastings.map((t) =>
        t.sheet ? { ...t, sheet: { ...t.sheet, photoIds: t.sheet.photoIds.filter((id) => images.has(id)) } } : t,
      )
      await db.replaceAll({ ...data, wines, tastings }, photos)
      await load()
    } finally {
      generation++
      store.restoring = false
    }
  })
}

/** Every record and photo as one consistent snapshot, once the pending writes are done. */
export function backupSnapshot(): Promise<{ data: db.Data; photos: Photo[] }> {
  return writes(async () => {
    const { data, photos } = await db.snapshot()
    const normalized = {
      ...data,
      wines: data.wines.map(normalizeWine),
      tastings: data.tastings.map(normalizeTasting),
      cellars: data.cellars.map(normalizeCellar),
      movements: data.movements.map(normalizeMovement),
    }
    return { data: normalized, photos }
  })
}

async function load(): Promise<void> {
  const all = await db.loadAll(() => (store.blocked = true))
  if (all.cellars.length === 0) {
    all.cellars = [defaultCellar()]
    await db.putCellars(all.cellars)
  }
  store.wines = all.wines.map(normalizeWine)
  store.tastings = all.tastings.map(normalizeTasting)
  store.cellars = all.cellars.map(normalizeCellar)
  store.movements = all.movements.map(normalizeMovement)
  const cellarIds = new Set(all.cellars.map((c) => c.id))
  const orphans = all.racks.filter((r) => !cellarIds.has(r.cellarId))
  for (const r of orphans) await db.deleteRack(r.id)
  store.racks = all.racks.filter((r) => cellarIds.has(r.cellarId))
  store.placements = all.placements
  await freeStalePlacements()
  store.loaded = true
}

/** Empties slots whose bottle no longer exists, e.g. after deleting an addition from the history. */
async function freeStalePlacements(): Promise<void> {
  const wineIds = new Set(store.wines.map((w) => w.id))
  const stale = new Set(stalePlacements(wineIds, store.racks, store.placements, stock).map((p) => p.id))
  if (stale.size === 0) return
  await db.updatePlacements([], [...stale])
  store.placements = store.placements.filter((p) => !stale.has(p.id))
}

export function tastingsFor(wineId: string): Tasting[] {
  return store.tastings
    .filter((t) => t.wineId === wineId)
    .sort((a, b) => b.date.localeCompare(a.date))
}

export function movementsFor(wineId: string): Movement[] {
  return store.movements
    .filter((m) => m.wineId === wineId)
    .sort((a, b) => b.date.localeCompare(a.date))
}

/** A wine's new label photo, or null to remove it, chosen in an editor that showed `replaces`. */
export interface PhotoChange {
  photo: Photo | null
  /** The wine's photoId as the editor showed it. */
  replaces: string | null
}

/** How a wine edit ended: 'stale' when the data changed under the editor, 'failed' when the write did. */
export type Patched = 'saved' | 'stale' | 'failed'

/**
 * Changes a wine, applying `patch` to the wine as the previous writes left it, and `picture`
 * in the same write, deleting the photo it replaces. Stale when the wine is gone, when a
 * restore ran since `since`, a storeGeneration() read when an editor opened, or when the
 * wine's photo is no longer the one `picture` replaces.
 */
export function patchWine(id: string, patch: (wine: Wine) => Partial<Wine>, since = generation, picture?: PhotoChange): Promise<Patched> {
  return writes(async () => {
    if (since !== generation) return 'stale'
    const i = store.wines.findIndex((w) => w.id === id)
    if (i < 0) return 'stale'
    if (picture && store.wines[i].photoId !== picture.replaces) return 'stale'
    const wine = { ...store.wines[i], ...patch($state.snapshot(store.wines[i])), ...(picture && { photoId: picture.photo?.id ?? null }) }
    // An edit of the grapes alone must not leave shares of grapes it removed.
    wine.grapeShares = cleanShares(wine.grapes, wine.grapeShares)
    try {
      await db.putWine($state.snapshot(wine), picture?.photo ?? null, [], picture?.replaces ?? null)
    } catch (e) {
      console.error('Saving the wine failed', e)
      return 'failed'
    }
    store.wines[i] = wine
    touchWines(id)
    return 'saved'
  })
}

/**
 * Sets a wine's current value, recording it in the history once per `date`. Compares against
 * the value the previous writes left, so a correction queued behind an edit still lands.
 */
export function setWineValue(id: string, value: number | null, date: string): Promise<Patched> {
  return patchWine(id, (w) =>
    value === w.value ? {} : { value, valueHistory: [...w.valueHistory.filter((p) => p.date !== date), { date, value }] },
  )
}

/**
 * Adds a new wine with its label photo and stock additions, all or nothing. False when a
 * restore ran since `since`, a storeGeneration() read when the save started, when an
 * addition's cellar is gone, or when the write fails.
 */
export function addWine(wine: Wine, photo: Photo | null, movements: Movement[], since: number): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const wineIds = new Set([...store.wines.map((w) => w.id), wine.id])
    if (!canRecord(stock, movements, wineIds, new Set(store.cellars.map((c) => c.id)))) return false
    wine = { ...wine, grapeShares: cleanShares(wine.grapes, wine.grapeShares) }
    try {
      await db.putWine($state.snapshot(wine), photo, movements)
    } catch {
      // The transaction rolled back, so the caller keeps the draft and can retry without a duplicate.
      return false
    }
    store.wines.push(wine)
    store.movements.push(...movements)
    return true
  })
}

/**
 * Adds stock additions to a stored wine, giving it `photo` and `lwin` when it has none yet,
 * all or nothing. Returns the wine as saved; null when it is gone, has a code other than
 * `lwin`, a restore ran since `since`, an addition's cellar is gone, or the write fails.
 */
export function addToWine(id: string, photo: Photo | null, lwin: string | null, movements: Movement[], since: number): Promise<Wine | null> {
  return writes(async () => {
    if (since !== generation) return null
    const i = store.wines.findIndex((w) => w.id === id)
    if (i < 0) return null
    if (!canRecord(stock, movements, new Set(store.wines.map((w) => w.id)), new Set(store.cellars.map((c) => c.id)))) return null
    const current = store.wines[i]
    if (lwin && current.lwin && lwin !== current.lwin) return null
    const newPhoto = current.photoId ? null : photo
    const newLwin = current.lwin ? null : lwin
    if (!newPhoto && !newLwin && movements.length === 0) return current
    const wine = { ...current, ...(newPhoto && { photoId: newPhoto.id }), ...(newLwin && { lwin: newLwin }) }
    try {
      await db.putWine($state.snapshot(wine), newPhoto, movements)
    } catch {
      return null
    }
    store.wines[i] = wine
    store.movements.push(...movements)
    touchWines(id)
    return wine
  })
}

/** Stores a thumbnail made for a photo read at `since`, unless a restore or deletion dropped the photo. */
export function saveThumb(photo: Photo, since: number): Promise<void> {
  return writes(async () => {
    if (since === generation && store.wines.some((w) => w.photoId === photo.id)) await db.putPhoto(photo)
  })
}

/** Deletes a wine as the previous writes left it, with its photo, tastings, stock and slots. */
export function removeWine(id: string): Promise<void> {
  return writes(async () => {
    const wine = store.wines.find((w) => w.id === id)
    if (!wine) return
    await db.deleteWine($state.snapshot(wine))
    store.wines = store.wines.filter((w) => w.id !== id)
    store.tastings = store.tastings.filter((t) => t.wineId !== id)
    store.movements = store.movements.filter((m) => m.wineId !== id)
    store.placements = store.placements.filter((p) => p.wineId !== id)
  })
}

/** How a tasting form's save relates to the stored tastings. */
export interface TastingSave {
  /** A storeGeneration() read when the form opened. */
  since: number
  /** The form edits a stored tasting rather than creating one. */
  edit?: boolean
  /** Photos the tasting gained. */
  added?: Photo[]
  /** Photos it no longer shows. */
  removedPhotoIds?: string[]
}

/**
 * Saves a tasting with its photo changes. False when its wine is gone, a restore ran
 * since the form opened, or the tasting it edits was deleted.
 */
export function saveTasting(tasting: Tasting, { since, edit = false, added = [], removedPhotoIds = [] }: TastingSave): Promise<boolean> {
  return writes(async () => {
    if (since !== generation || !store.wines.some((w) => w.id === tasting.wineId)) return false
    if (edit && !store.tastings.some((t) => t.id === tasting.id)) return false
    await db.putTasting($state.snapshot(tasting), added, removedPhotoIds)
    const i = store.tastings.findIndex((t) => t.id === tasting.id)
    if (i >= 0) store.tastings[i] = tasting
    else store.tastings.push(tasting)
    return true
  })
}

export function removeTasting(tasting: Tasting): Promise<void> {
  return writes(async () => {
    const current = store.tastings.find((t) => t.id === tasting.id)
    if (!current) return
    await db.deleteTasting($state.snapshot(current))
    store.tastings = store.tastings.filter((t) => t.id !== tasting.id)
  })
}

/**
 * Records movements, emptying the slots of bottles that leave; `chosen` names them
 * when only some of a wine's slots empty. False when a wine or cellar is gone, a
 * movement would take more bottles than its cellar holds, or `chosen` no longer fits.
 */
export function addMovements(movements: Movement[], chosen: string[] = []): Promise<boolean> {
  return writes(async () => {
    const losses = movements.filter((m) => m.kind !== 'add')
    const freed = freedSlots(losses, chosen, store.racks, store.placements, stock)
    return freed !== null && recordMovements(movements, freed, [])
  })
}

async function recordMovements(movements: Movement[], freed: string[], placed: Placement[]): Promise<boolean> {
  const wineIds = new Set(store.wines.map((w) => w.id))
  if (!canRecord(stock, movements, wineIds, new Set(store.cellars.map((c) => c.id)))) return false
  await db.putMovements(movements, freed, placed)
  store.movements.push(...movements)
  touchWines(...movements.map((m) => m.wineId))
  const gone = new Set([...freed, ...placed.map((p) => p.id)])
  if (gone.size > 0) store.placements = [...store.placements.filter((p) => !gone.has(p.id)), ...placed]
  await freeStalePlacements()
  return true
}

/** Records drinking the bottle in `placement` and empties its slot. False when the slot no longer holds it. */
export function drink(placement: Placement): Promise<boolean> {
  return writes(async () => {
    const rack = store.racks.find((r) => r.id === placement.rackId)
    if (!rack || !holds(store.placements, placement)) return false
    const consume: Movement = {
      id: crypto.randomUUID(),
      wineId: placement.wineId,
      date: today(),
      kind: 'consume',
      quantity: 1,
      cellarId: rack.cellarId,
      toCellarId: null,
      unitPrice: null,
      place: '',
      note: '',
    }
    return recordMovements([consume], [placement.id], [])
  })
}

/** Puts a bottle of `wineId` in `slot`. False when the slot is filled or gone, or every bottle is placed. */
export function placeBottle(slot: Slot, wineId: string): Promise<boolean> {
  return writes(async () => {
    if (!canPlace(slot, wineId, store.racks, store.placements, stock)) return false
    await commitPlacements([place(slot, wineId)], [])
    touchWines(wineId)
    return true
  })
}

/** Moves the bottle in `from` to `to`, recording transfers between cellars. False when the move no longer applies. */
export function moveBottle(from: Placement, to: Slot): Promise<boolean> {
  return writes(async () => {
    const move = planMove(from, to, store.racks, store.placements, today(), () => crypto.randomUUID())
    if (!move) return false
    if (move.transfers.length > 0) return recordMovements(move.transfers, move.freed, move.put)
    await commitPlacements(move.put, move.freed)
    return true
  })
}

/** Empties the slot of `placement`. False when the slot no longer holds that bottle. */
export function unplace(placement: Placement): Promise<boolean> {
  return writes(async () => {
    if (!holds(store.placements, placement)) return false
    await commitPlacements([], [placement.id])
    touchWines(placement.wineId)
    return true
  })
}

async function commitPlacements(put: Placement[], remove: string[]): Promise<void> {
  await db.updatePlacements(put, remove)
  const gone = new Set([...remove, ...put.map((p) => p.id)])
  store.placements = [...store.placements.filter((p) => !gone.has(p.id)), ...put]
}

/**
 * Deletes a movement, emptying the slots of bottles that disappear; `chosen` names them
 * when only some of a wine's slots empty. 'stale' when the movement is gone or `chosen` no
 * longer fits; 'unbalanced' when undoing it would leave a cellar below zero bottles or
 * return bottles to a deleted cellar.
 */
export function removeMovement(id: string, chosen: string[] = []): Promise<'removed' | 'stale' | 'unbalanced'> {
  return writes(async () => {
    const m = store.movements.find((x) => x.id === id)
    if (!m) return 'stale'
    const cellarId = cellarLosing(m)
    const losses = cellarId ? [{ wineId: m.wineId, cellarId, quantity: m.quantity }] : []
    const returnsTo = m.kind === 'add' ? null : m.cellarId
    const inverse = losses.map((l) => ({ ...m, ...l, kind: 'consume' as const, toCellarId: null }))
    if ((returnsTo && !store.cellars.some((c) => c.id === returnsTo)) || !withinStock(stock, inverse)) return 'unbalanced'
    const freed = freedSlots(losses, chosen, store.racks, store.placements, stock)
    if (!freed) return 'stale'
    await db.deleteMovement(id, freed)
    store.movements = store.movements.filter((x) => x.id !== id)
    touchWines(m.wineId)
    if (freed.length > 0) store.placements = store.placements.filter((p) => !freed.includes(p.id))
    await freeStalePlacements()
    return 'removed'
  })
}

async function putCellars(cellars: Cellar[]): Promise<void> {
  await db.putCellars($state.snapshot(cellars))
  for (const c of cellars) {
    const i = store.cellars.findIndex((x) => x.id === c.id)
    if (i >= 0) store.cellars[i] = c
    else store.cellars.push(c)
  }
}

export function addCellar(cellar: Cellar): Promise<void> {
  return writes(() => putCellars([cellar]))
}

/** Changes a cellar, applying `patch` to the cellar as the previous writes left it. */
export function patchCellar(id: string, patch: (cellar: Cellar) => Cellar): Promise<void> {
  return writes(async () => {
    const current = store.cellars.find((c) => c.id === id)
    if (current) await putCellars([patch(current)])
  })
}

/** Swaps the display positions of two cellars. */
export function swapCellars(a: string, b: string): Promise<void> {
  return writes(async () => {
    const [x, y] = [store.cellars.find((c) => c.id === a), store.cellars.find((c) => c.id === b)]
    if (x && y) await putCellars([{ ...x, position: y.position }, { ...y, position: x.position }])
  })
}

/**
 * Deletes a cellar, moving its bottles to `targetId` or, when null, out of stock.
 * `bottles` is the count the user approved. False when it is the last cellar, either
 * cellar is gone, or the cellar no longer holds `bottles`.
 */
export function removeCellar(id: string, targetId: string | null, bottles: number): Promise<boolean> {
  return writes(async () => {
    if (!canRemoveCellar(store.cellars.map((c) => c.id), id, targetId)) return false
    if (cellarBottles(stock, id) !== bottles) return false
    const emptying = emptyCellar(stock, id, targetId, today(), () => crypto.randomUUID())
    await db.deleteCellar(id, emptying)
    store.movements.push(...emptying)
    if (targetId) touchWines(...emptying.map((m) => m.wineId))
    store.cellars = store.cellars.filter((c) => c.id !== id)
    const rackIds = new Set(store.racks.filter((r) => r.cellarId === id).map((r) => r.id))
    store.racks = store.racks.filter((r) => !rackIds.has(r.id))
    store.placements = store.placements.filter((p) => !rackIds.has(p.rackId))
    return true
  })
}

/** Saves racks and empties the slots they no longer hold. */
async function putRacks(racks: Rack[]): Promise<void> {
  const outsides = racks.flatMap((r) => outside(r, store.placements))
  const dropped = outsides.map((p) => p.id)
  await db.putRacks($state.snapshot(racks), dropped)
  for (const r of racks) {
    const i = store.racks.findIndex((x) => x.id === r.id)
    if (i >= 0) store.racks[i] = r
    else store.racks.push(r)
  }
  if (dropped.length === 0) return
  store.placements = store.placements.filter((p) => !dropped.includes(p.id))
  touchWines(...outsides.map((p) => p.wineId))
}

/** Adds a rack. False when its cellar is gone. */
export function addRack(rack: Rack): Promise<boolean> {
  return writes(async () => {
    if (!store.cellars.some((c) => c.id === rack.cellarId)) return false
    await putRacks([rack])
    return true
  })
}

/**
 * Saves an edited rack, keeping its current position; bottles outside its new size leave
 * their slots. False when the rack is gone or it would drop a placement not in `approved`.
 */
export function updateRack(rack: Rack, approved: string[] = []): Promise<boolean> {
  return writes(async () => {
    const current = store.racks.find((r) => r.id === rack.id)
    const next = current && { ...rack, position: current.position }
    if (!next || !approvedDrops(next, store.placements, approved)) return false
    await putRacks([next])
    return true
  })
}

/** Swaps the display positions of two racks. */
export function swapRacks(a: string, b: string): Promise<void> {
  return writes(async () => {
    const [x, y] = [store.racks.find((r) => r.id === a), store.racks.find((r) => r.id === b)]
    if (x && y) await putRacks([{ ...x, position: y.position }, { ...y, position: x.position }])
  })
}

export function removeRack(id: string): Promise<void> {
  return writes(async () => {
    await db.deleteRack(id)
    const freed = store.placements.filter((p) => p.rackId === id).map((p) => p.wineId)
    store.racks = store.racks.filter((r) => r.id !== id)
    store.placements = store.placements.filter((p) => p.rackId !== id)
    touchWines(...freed)
  })
}

/**
 * Plans the import against the stored wines and cellars and commits it atomically:
 * new wines, codes for stored wines, new cellars and stock additions. Returns the plan it committed.
 */
export function applyImport(rows: ImportRow[], ctx: Omit<PlanContext, 'cellars'>): Promise<ImportPlan> {
  return writes(async () => {
    const plan = planImport(rows, store.wines, { ...ctx, cellars: store.cellars })
    const { wines, cellars, movements } = plan
    const coded = store.wines.flatMap((w) => {
      const lwin = plan.codes.get(w.id)
      return lwin ? [{ ...$state.snapshot(w), lwin }] : []
    })
    await db.putImport({ wines: [...wines, ...coded], cellars, movements })
    for (const w of coded) store.wines[store.wines.findIndex((x) => x.id === w.id)] = w
    store.wines.push(...wines)
    store.cellars.push(...cellars)
    store.movements.push(...movements)
    touchWines(...movements.map((m) => m.wineId))
    return plan
  })
}
