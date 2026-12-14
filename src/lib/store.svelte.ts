import * as db from './db'
import { defaultCellar, normalizeData } from './migrate'
import { canRecord, canRemoveCellar, cellarBottles, computeStock, emptyCellar, latestAddition, withinStock } from './stock'
import { today } from './due'
import { cleanShares } from './grapes'
import { valuePatch } from './details'
import { planImport, type ImportPlan, type ImportRow, type PlanContext } from './csvImport'
import { touchWines } from './recent.svelte'
import { approvedDrops, canPlace, cellarLosing, freedSlots, holds, outside, place, planCopy, planMove, stalePlacements, type Slot } from './racks'
import { appendPhotos, limitPhotos, replacePhoto, sameIds } from './photos'
import { serial } from './serial'
import { matchCandidate, matchRow, matchWine, type Matchable } from './draft'
import { identity } from './text'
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

let textSaves = $state(0)

/** Counts the savePhotoTexts calls that changed a photo: an effect reading it reruns after each. */
export function photoTextRevision(): number {
  return textSaves
}

let textsChanged = $state.raw<readonly string[]>([])

/** The photos whose text the last savePhotoTexts call that changed any changed. */
export function changedPhotoTexts(): readonly string[] {
  return textsChanged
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

/** Reads every record again, as another window of the app changed them. */
export function reloadStore(): Promise<void> {
  return writes(load)
}

/**
 * Replaces all data with a backup once the pending writes are done. Wines and tastings
 * lose the photo references the backup has no image for, and wines the photos past
 * MAX_PHOTOS, whose images are not stored. Returns how many photos the wines lost to the limit.
 */
export function restore(data: db.Data, photos: Photo[]): Promise<number> {
  return writes(async () => {
    store.restoring = true
    generation++
    try {
      const images = new Set(photos.map((p) => p.id))
      const wines = data.wines.map((w) => ({ ...w, photoIds: w.photoIds.filter((id) => images.has(id)) }))
      const tastings = data.tastings.map((t) =>
        t.sheet ? { ...t, sheet: { ...t.sheet, photoIds: t.sheet.photoIds.filter((id) => images.has(id)) } } : t,
      )
      const limited = limitPhotos({ ...data, wines, tastings }, photos)
      await db.replaceAll(limited.data, limited.photos)
      await load()
      return limited.dropped
    } finally {
      generation++
      store.restoring = false
    }
  })
}

function upsert<T extends { id: string }>(list: T[], ...items: T[]): void {
  for (const item of items) {
    const i = list.findIndex((x) => x.id === item.id)
    if (i >= 0) list[i] = item
    else list.push(item)
  }
}

function applyPlacements(put: Placement[], remove: string[]): void {
  if (put.length === 0 && remove.length === 0) return
  const gone = new Set([...remove, ...put.map((p) => p.id)])
  store.placements = [...store.placements.filter((p) => !gone.has(p.id)), ...put]
}

/** Every record and photo as one consistent snapshot, once the pending writes are done. */
export function backupSnapshot(): Promise<{ data: db.Data; photos: Photo[] }> {
  return writes(async () => {
    const { data, photos } = await db.snapshot()
    return { data: normalizeData(data), photos }
  })
}

async function load(): Promise<void> {
  let all: db.Data
  try {
    all = await db.loadAll(() => (store.blocked = true))
  } finally {
    store.blocked = false
  }
  if (all.cellars.length === 0) {
    all.cellars = [defaultCellar()]
    await db.putCellars(all.cellars)
  }
  const data = normalizeData(all)
  store.wines = data.wines
  store.tastings = data.tastings
  store.cellars = data.cellars
  store.movements = data.movements
  const cellarIds = new Set(data.cellars.map((c) => c.id))
  const orphans = data.racks.filter((r) => !cellarIds.has(r.cellarId))
  for (const r of orphans) await db.deleteRack(r.id)
  store.racks = data.racks.filter((r) => cellarIds.has(r.cellarId))
  store.placements = data.placements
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

/** A wine's photos as an editor that showed `replaces` left them. */
export interface PhotoChange {
  /** Cover first. */
  photoIds: string[]
  /** The new or recropped photos among them. */
  added: Photo[]
  /** The wine's photoIds as the editor showed them; those no longer in `photoIds` are deleted. */
  replaces: string[]
}

/** How a wine edit ended: 'stale' when the data changed under the editor, 'failed' when the write did. */
export type Patched = 'saved' | 'stale' | 'failed'

/**
 * Changes a wine, applying `patch` to the wine as the previous writes left it, and `picture`
 * in the same write, deleting the photos it drops. Stale when the wine is gone, when a
 * restore ran since `since`, a storeGeneration() read when an editor opened, or when the
 * wine's photos are no longer the ones `picture` replaces.
 */
export function patchWine(id: string, patch: (wine: Wine) => Partial<Wine>, since = generation, picture?: PhotoChange): Promise<Patched> {
  return writes(async () => {
    if (since !== generation) return 'stale'
    const i = store.wines.findIndex((w) => w.id === id)
    if (i < 0) return 'stale'
    if (picture && !sameIds(store.wines[i].photoIds, picture.replaces)) return 'stale'
    const wine = { ...store.wines[i], ...patch($state.snapshot(store.wines[i])), ...(picture && { photoIds: picture.photoIds }) }
    // An edit of the grapes alone must not leave shares of grapes it removed.
    wine.grapeShares = cleanShares(wine.grapes, wine.grapeShares)
    const dropped = picture ? picture.replaces.filter((id) => !picture.photoIds.includes(id)) : []
    try {
      await db.putWine($state.snapshot(wine), picture?.added ?? [], [], dropped)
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
 * Applies `fill` to every wine as the previous writes left it, saving those it changes,
 * without marking them recently used. Returns how many it saved; stops at a failed write.
 */
export function fillWines(fill: (wine: Wine) => Partial<Wine> | null): Promise<number> {
  return writes(async () => {
    let saved = 0
    for (const [i, current] of store.wines.entries()) {
      const patch = fill($state.snapshot(current))
      if (!patch) continue
      const wine = { ...current, ...patch }
      try {
        await db.putWine($state.snapshot(wine))
      } catch (e) {
        console.error('Saving the wine failed', e)
        break
      }
      store.wines[i] = wine
      saved++
    }
    return saved
  })
}

/**
 * Sets a wine's current value, recording it in the history once per `date`. Compares against
 * the value the previous writes left, so a correction queued behind an edit still lands.
 */
export function setWineValue(id: string, value: number | null, date: string, since = generation): Promise<Patched> {
  return patchWine(id, (w) => valuePatch(w, value, date), since)
}

/**
 * Adds a new wine with its photos and stock additions, all or nothing. False when a
 * restore ran since `since`, a storeGeneration() read when the save started, when an
 * addition's cellar is gone, or when the write fails.
 */
export function addWine(wine: Wine, photos: Photo[], movements: Movement[], since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const wineIds = new Set([...store.wines.map((w) => w.id), wine.id])
    if (!canRecord(stock, movements, wineIds, new Set(store.cellars.map((c) => c.id)))) return false
    wine = { ...wine, grapeShares: cleanShares(wine.grapes, wine.grapeShares) }
    try {
      await db.putWine($state.snapshot(wine), photos, $state.snapshot(movements))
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
 * Adds a new wine with its first tasting and their photos, all or nothing, without stock.
 * False when a restore ran since `since` or the write fails.
 */
export function addTastedWine(wine: Wine, tasting: Tasting, photos: Photo[], since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    wine = { ...wine, grapeShares: cleanShares(wine.grapes, wine.grapeShares) }
    try {
      await db.putWineTasting($state.snapshot(wine), $state.snapshot(tasting), photos)
    } catch {
      return false
    }
    store.wines.push(wine)
    store.tastings.push(tasting)
    return true
  })
}

/**
 * Adds stock additions and `photos` to a stored wine, after its own photos and as many as fit,
 * and gives it the code and site of `draft` when it has none, all or nothing. Returns the wine
 * as saved and how many of `photos` did not fit; null when it is gone, no longer matches `draft`
 * (see matchWine), a restore ran since `since`, an addition's cellar is gone, or the write fails.
 */
export function addToWine(
  id: string,
  photos: Photo[],
  draft: Matchable | null,
  movements: Movement[],
  since = generation,
): Promise<{ wine: Wine; dropped: number } | null> {
  return writes(async () => {
    if (since !== generation) return null
    const i = store.wines.findIndex((w) => w.id === id)
    if (i < 0) return null
    if (!canRecord(stock, movements, new Set(store.wines.map((w) => w.id)), new Set(store.cellars.map((c) => c.id)))) return null
    const current = store.wines[i]
    if (draft && !matchWine(matchRow(draft), [matchCandidate(current)])) return null
    const { ids: photoIds, dropped } = appendPhotos(current.photoIds, photos.map((p) => p.id))
    const added = photos.filter((p) => photoIds.includes(p.id) && !current.photoIds.includes(p.id))
    const lwin = current.lwin ?? draft?.lwin ?? null
    const site = identity(current.site) || !draft?.site.trim() ? current.site : draft.site.trim()
    if (added.length === 0 && lwin === current.lwin && site === current.site && movements.length === 0) {
      return { wine: current, dropped: dropped.length }
    }
    const wine = { ...current, photoIds, lwin, site }
    try {
      await db.putWine($state.snapshot(wine), added, $state.snapshot(movements))
    } catch {
      return null
    }
    store.wines[i] = wine
    store.movements.push(...movements)
    touchWines(id)
    return { wine, dropped: dropped.length }
  })
}

/** Stores a thumbnail made for a photo read at `since`, unless a restore or deletion dropped the photo. */
export function saveThumb(photo: Photo, since: number): Promise<void> {
  return writes(async () => {
    if (since !== generation || !store.wines.some((w) => w.photoIds.includes(photo.id))) return
    // Read again, so a text saved since `photo` was read is kept.
    const current = await db.getPhoto(photo.id)
    if (current) await db.putPhotos([{ ...current, thumb: photo.thumb }])
  })
}

/**
 * Sets the text of stored wine photos, by photo id, on the photos as the previous writes left
 * them. With `fill`, a photo that already has a text keeps it, so a transcription never replaces
 * one typed meanwhile. Photos no wine shows are skipped. False when a restore ran since `since`
 * or the write failed.
 */
export function savePhotoTexts(texts: Record<string, string>, { since = generation, fill = false } = {}): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const shown = new Set(store.wines.flatMap((w) => w.photoIds))
    try {
      const photos = await Promise.all(Object.keys(texts).filter((id) => shown.has(id)).map((id) => db.getPhoto(id)))
      const changed = photos.flatMap((p) => (p && !(fill && p.text !== undefined) ? [{ ...p, text: texts[p.id] }] : []))
      if (changed.length > 0) {
        await db.putPhotos(changed)
        textSaves++
        textsChanged = changed.map((p) => p.id)
      }
    } catch (e) {
      console.error('Saving the photo text failed', e)
      return false
    }
    return true
  })
}

/** Deletes a wine as the previous writes left it, with its photos, tastings, stock and slots. */
export function removeWine(id: string, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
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
  /** The tasting's photoIds as the form showed them; those it no longer shows are deleted. */
  replaces?: string[]
}

/**
 * Saves a tasting with its photo changes. False when its wine is gone, a restore ran
 * since the form opened, or the tasting it edits was deleted or its photos are no longer
 * the ones `replaces` names.
 */
export function saveTasting(tasting: Tasting, { since, edit = false, added = [], replaces = [] }: TastingSave): Promise<boolean> {
  return writes(async () => {
    if (since !== generation || !store.wines.some((w) => w.id === tasting.wineId)) return false
    if (edit) {
      const current = store.tastings.find((t) => t.id === tasting.id)
      if (!current || !sameIds(current.sheet?.photoIds ?? [], replaces)) return false
    }
    const kept = tasting.sheet?.photoIds ?? []
    await db.putTasting($state.snapshot(tasting), added, replaces.filter((id) => !kept.includes(id)))
    upsert(store.tastings, tasting)
    return true
  })
}

/**
 * Puts `photo`, a crop of photo `from`, in its place among a stored tasting's photos and
 * deletes `from`. False when a restore ran since `since`, the tasting or that photo is
 * gone, or the write fails.
 */
export function replaceTastingPhoto(tastingId: string, from: string, photo: Photo, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const current = store.tastings.find((t) => t.id === tastingId)
    if (!current?.sheet?.photoIds.includes(from)) return false
    const tasting = { ...current, sheet: { ...current.sheet, photoIds: replacePhoto(current.sheet.photoIds, from, photo.id) } }
    try {
      await db.putTasting($state.snapshot(tasting), [photo], [from])
    } catch {
      return false
    }
    upsert(store.tastings, tasting)
    return true
  })
}

export function removeTasting(tasting: Tasting, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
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
export function addMovements(movements: Movement[], chosen: string[] = [], since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const losses = movements.filter((m) => m.kind !== 'add')
    const freed = freedSlots(losses, chosen, store.racks, store.placements, stock)
    return freed !== null && recordMovements(movements, freed, [])
  })
}

async function recordMovements(movements: Movement[], freed: string[], placed: Placement[], vacant = false): Promise<boolean> {
  const wineIds = new Set(store.wines.map((w) => w.id))
  if (!canRecord(stock, movements, wineIds, new Set(store.cellars.map((c) => c.id)))) return false
  await db.putMovements($state.snapshot(movements), freed, $state.snapshot(placed), vacant)
  store.movements.push(...movements)
  touchWines(...movements.map((m) => m.wineId))
  applyPlacements(placed, freed)
  await freeStalePlacements()
  return true
}

/** Records drinking the bottle in `placement` and empties its slot. False when the slot no longer holds it. */
export function drink(placement: Placement, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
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
export function placeBottle(slot: Slot, wineId: string, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    if (!canPlace(slot, wineId, store.racks, store.placements, stock)) return false
    await commitPlacements([place(slot, wineId)], [])
    touchWines(wineId)
    return true
  })
}

/** Moves the bottle in `from` to `to`, recording transfers between cellars. False when the move no longer applies. */
export function moveBottle(from: Placement, to: Slot, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const move = planMove(from, to, store.racks, store.placements, today(), () => crypto.randomUUID())
    if (!move) return false
    if (move.transfers.length > 0) return recordMovements(move.transfers, move.freed, move.put)
    await commitPlacements(move.put, move.freed)
    touchWines(from.wineId)
    return true
  })
}

/**
 * Adds a bottle of `wineId` in each of the `slots`, bought like its latest addition. False, writing
 * nothing, when a slot is filled (here or in another tab) or gone, or the wine is gone.
 */
export function copyBottle(wineId: string, slots: Slot[], since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const copy = planCopy(wineId, slots, store.racks, store.placements, latestAddition(store.movements, wineId), today(), () => crypto.randomUUID())
    if (!copy) return false
    try {
      return await recordMovements(copy.movements, [], copy.placed, true)
    } catch (e) {
      if (e instanceof db.SlotTaken) return false
      throw e
    }
  })
}

/** Empties the slot of `placement`. False when the slot no longer holds that bottle. */
export function unplace(placement: Placement, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    if (!holds(store.placements, placement)) return false
    await commitPlacements([], [placement.id])
    touchWines(placement.wineId)
    return true
  })
}

async function commitPlacements(put: Placement[], remove: string[]): Promise<void> {
  await db.updatePlacements($state.snapshot(put), remove)
  applyPlacements(put, remove)
}

/**
 * Deletes a movement, emptying the slots of bottles that disappear; `chosen` names them
 * when only some of a wine's slots empty. 'stale' when the movement is gone or `chosen` no
 * longer fits; 'unbalanced' when undoing it would leave a cellar below zero bottles or
 * return bottles to a deleted cellar.
 */
export function removeMovement(id: string, chosen: string[] = [], since = generation): Promise<'removed' | 'stale' | 'unbalanced'> {
  return writes(async () => {
    if (since !== generation) return 'stale'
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
    applyPlacements([], freed)
    await freeStalePlacements()
    return 'removed'
  })
}

async function putCellars(cellars: Cellar[]): Promise<void> {
  await db.putCellars($state.snapshot(cellars))
  upsert(store.cellars, ...cellars)
}

export function addCellar(cellar: Cellar, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
    await putCellars([cellar])
  })
}

/** Changes a cellar, applying `patch` to the cellar as the previous writes left it. */
export function patchCellar(id: string, patch: (cellar: Cellar) => Cellar, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
    const current = store.cellars.find((c) => c.id === id)
    if (current) await putCellars([patch($state.snapshot(current))])
  })
}

/** Swaps the display positions of two cellars. */
export function swapCellars(a: string, b: string, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
    const [x, y] = [store.cellars.find((c) => c.id === a), store.cellars.find((c) => c.id === b)]
    if (x && y) await putCellars([{ ...x, position: y.position }, { ...y, position: x.position }])
  })
}

/**
 * Deletes a cellar, moving its bottles to `targetId` or, when null, out of stock.
 * `bottles` is the count the user approved. False when it is the last cellar, either
 * cellar is gone, or the cellar no longer holds `bottles`.
 */
export function removeCellar(id: string, targetId: string | null, bottles: number, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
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
  upsert(store.racks, ...racks)
  if (dropped.length === 0) return
  applyPlacements([], dropped)
  touchWines(...outsides.map((p) => p.wineId))
}

/** Adds a rack. False when its cellar is gone. */
export function addRack(rack: Rack, since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    if (!store.cellars.some((c) => c.id === rack.cellarId)) return false
    await putRacks([rack])
    return true
  })
}

/**
 * Saves an edited rack, keeping its current position; bottles outside its new size leave
 * their slots. False when the rack is gone or it would drop a placement not in `approved`.
 */
export function updateRack(rack: Rack, approved: string[] = [], since = generation): Promise<boolean> {
  return writes(async () => {
    if (since !== generation) return false
    const current = store.racks.find((r) => r.id === rack.id)
    const next = current && { ...rack, position: current.position }
    if (!next || !approvedDrops(next, store.placements, approved)) return false
    await putRacks([next])
    return true
  })
}

/** Swaps the display positions of two racks. */
export function swapRacks(a: string, b: string, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
    const [x, y] = [store.racks.find((r) => r.id === a), store.racks.find((r) => r.id === b)]
    if (x && y) await putRacks([{ ...x, position: y.position }, { ...y, position: x.position }])
  })
}

export function removeRack(id: string, since = generation): Promise<void> {
  return writes(async () => {
    if (since !== generation) return
    await db.deleteRack(id)
    const freed = store.placements.filter((p) => p.rackId === id).map((p) => p.wineId)
    store.racks = store.racks.filter((r) => r.id !== id)
    store.placements = store.placements.filter((p) => p.rackId !== id)
    touchWines(...freed)
  })
}

/**
 * Plans the import against the stored wines and cellars and commits it atomically:
 * new wines, codes and sites for stored wines, new cellars and stock additions. Returns the plan it committed.
 */
export function applyImport(rows: ImportRow[], ctx: Omit<PlanContext, 'cellars'>, since = generation): Promise<ImportPlan> {
  return writes(async () => {
    if (since !== generation) return { matches: [], wines: [], filled: new Map(), cellars: [], movements: [] }
    const plan = planImport(rows, store.wines, { ...ctx, cellars: store.cellars })
    const { wines, cellars, movements } = plan
    const filled = store.wines.flatMap((w) => {
      const fields = plan.filled.get(w.id)
      return fields ? [{ ...$state.snapshot(w), ...fields }] : []
    })
    await db.putImport({
      wines: $state.snapshot([...wines, ...filled]),
      cellars: $state.snapshot(cellars),
      movements: $state.snapshot(movements),
    })
    upsert(store.wines, ...filled)
    store.wines.push(...wines)
    store.cellars.push(...cellars)
    store.movements.push(...movements)
    touchWines(...movements.map((m) => m.wineId))
    return plan
  })
}
