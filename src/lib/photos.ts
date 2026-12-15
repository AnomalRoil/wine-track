import type { Data } from './db'
import type { Photo } from './types'

/** Most photos a wine keeps, e.g. front and back labels plus a few details. */
export const MAX_PHOTOS = 6

/** `ids` with `id` moved first, where lists and cards show it. */
export function makeCover(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? [id, ...ids.filter((x) => x !== id)] : [...ids]
}

/**
 * `ids` followed by as many of `added` as fit under MAX_PHOTOS, in order, and the new ones left
 * out. Every path that adds photos to a wine goes through it. Ids already in the list, or repeated
 * in `added`, are skipped without counting as left out; `ids` is kept whole even past the limit.
 */
export function appendPhotos(ids: readonly string[], added: readonly string[]): { ids: string[]; dropped: string[] } {
  const fresh = [...new Set(added)].filter((id) => !ids.includes(id))
  const room = Math.max(0, MAX_PHOTOS - ids.length)
  return { ids: [...ids, ...fresh.slice(0, room)], dropped: fresh.slice(room) }
}

/** `ids` with `from` replaced by `to` in place, e.g. after a crop gave the photo a new id. */
export function replacePhoto(ids: readonly string[], from: string, to: string): string[] {
  return ids.map((id) => (id === from ? to : id))
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

/**
 * `data` with each wine's photos cut to the first MAX_PHOTOS, `photos` without the images only
 * the cut ones showed, and how many photos were cut.
 */
export function limitPhotos(data: Data, photos: Photo[]): { data: Data; photos: Photo[]; dropped: number } {
  const cut: string[] = []
  const wines = data.wines.map((w) => {
    const { ids, dropped } = appendPhotos([], w.photoIds)
    cut.push(...dropped)
    return ids.length === w.photoIds.length ? w : { ...w, photoIds: ids }
  })
  const shown = new Set([...wines.flatMap((w) => w.photoIds), ...data.tastings.flatMap((t) => t.sheet?.photoIds ?? [])])
  const orphans = new Set(cut.filter((id) => !shown.has(id)))
  return { data: { ...data, wines }, photos: photos.filter((p) => !orphans.has(p.id)), dropped: cut.length }
}
