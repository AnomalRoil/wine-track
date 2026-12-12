/** Most photos a wine keeps, e.g. front and back labels plus a few details. */
export const MAX_PHOTOS = 6

/** `ids` with `id` moved first, where lists and cards show it. */
export function makeCover(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? [id, ...ids.filter((x) => x !== id)] : [...ids]
}

/** `ids` followed by as many of `added` as fit under MAX_PHOTOS. */
export function appendPhotos(ids: readonly string[], added: readonly string[]): string[] {
  return [...ids, ...added.filter((id) => !ids.includes(id))].slice(0, Math.max(ids.length, MAX_PHOTOS))
}

/** `ids` with `from` replaced by `to` in place, e.g. after a crop gave the photo a new id. */
export function replacePhoto(ids: readonly string[], from: string, to: string): string[] {
  return ids.map((id) => (id === from ? to : id))
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}
