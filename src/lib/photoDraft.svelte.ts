import { getPhoto } from './db'
import { makeThumb, processPhoto } from './photo'
import { appendPhotos, makeCover, MAX_PHOTOS, replacePhoto, sameIds } from './photos'
import type { Photo } from './types'

function without(photos: Record<string, Photo>, id: string): Record<string, Photo> {
  return Object.fromEntries(Object.entries(photos).filter(([key]) => key !== id))
}

/**
 * The text read on photos `ids`, in order, taken from `pending` or else the stored photo;
 * photos not read yet, without text or unreadable are left out.
 */
export async function photoTexts(ids: readonly string[], pending: Record<string, Photo> = {}): Promise<string[]> {
  const texts = await Promise.all(ids.map(async (id) => (pending[id] ?? (await getPhoto(id).catch(() => undefined)))?.text))
  return texts.filter((text): text is string => Boolean(text))
}

/** The photos an open form shows: stored ones by id, plus those taken or recropped in it. */
export class PhotoDraft {
  /** Cover first. */
  ids = $state<string[]>([])
  /** Photos taken or recropped in the form, not stored yet; replaced, never mutated, since IndexedDB cannot store proxies. */
  pending = $state.raw<Record<string, Photo>>({})
  /** Photos still being resized. */
  processing = $state(0)
  /** The latest photo could not be read; set until another is added or it is dismissed. */
  failed = $state(false)
  #tasks = new Set<Promise<void>>()
  /** Resolves once the photo picked before the latest one is in place, so photos keep their pick order. */
  #last: Promise<unknown> = Promise.resolve()
  // Bumped by reset and dispose, so photos still resizing then are dropped.
  #generation = 0

  constructor(ids: readonly string[] = []) {
    this.ids = [...ids]
  }

  /** No room for another photo, counting those being resized. */
  get full(): boolean {
    return this.ids.length + this.processing >= MAX_PHOTOS
  }

  /** Resizes `file` and appends it once the photos picked before it are in place. */
  add(file: File): Promise<void> {
    if (this.full) return Promise.resolve()
    const generation = this.#generation
    const previous = this.#last
    this.failed = false
    this.processing++
    const task = (async () => {
      let photo: Photo | null = null
      try {
        const blob = await processPhoto(file)
        photo = { id: crypto.randomUUID(), blob, thumb: await makeThumb(blob) }
      } catch {
        // Reported through `failed` below.
      }
      await previous
      if (generation !== this.#generation) return
      this.processing--
      if (!photo) {
        this.failed = true
        return
      }
      this.pending = { ...this.pending, [photo.id]: photo }
      this.ids = appendPhotos(this.ids, [photo.id])
    })()
    this.#last = task
    this.#tasks.add(task)
    void task.finally(() => this.#tasks.delete(task))
    return task
  }

  remove(id: string): void {
    this.ids = this.ids.filter((x) => x !== id)
    this.pending = without(this.pending, id)
  }

  cover(id: string): void {
    this.ids = makeCover(this.ids, id)
  }

  /** Puts `photo`, the recropped `id`, in its place. */
  crop(id: string, photo: Photo): void {
    this.pending = { ...without(this.pending, id), [photo.id]: photo }
    this.ids = replacePhoto(this.ids, id, photo.id)
  }

  /** Gives the photos not stored yet the text read on them, by id, keeping any they already have. */
  fillTexts(texts: Record<string, string>): void {
    const read = Object.entries(texts).filter(([id]) => this.pending[id] && this.pending[id].text === undefined)
    if (read.length === 0) return
    this.pending = { ...this.pending, ...Object.fromEntries(read.map(([id, text]) => [id, { ...this.pending[id], text }])) }
  }

  /** Sets the text of `id` when it is not stored yet; false for a stored photo, which the caller saves. */
  setText(id: string, text: string): boolean {
    if (!this.pending[id]) return false
    this.pending = { ...this.pending, [id]: { ...this.pending[id], text } }
    return true
  }

  /** The text read on the photos, in display order. */
  texts(): Promise<string[]> {
    return photoTexts(this.ids, this.pending)
  }

  dismiss(): void {
    this.failed = false
  }

  /** Resolves once no photo is being resized. */
  async settled(): Promise<void> {
    while (this.#tasks.size > 0) await Promise.all(this.#tasks)
  }

  /** The photos not stored yet, in display order. */
  added(): Photo[] {
    return this.ids.flatMap((id) => (this.pending[id] ? [this.pending[id]] : []))
  }

  /**
   * The photos to save once none is being resized, or undefined when they still are `stored`.
   * Throws while the latest photo is unreadable, so a save stops until it is dismissed or another is added.
   */
  async change(stored: readonly string[]): Promise<{ photoIds: string[]; added: Photo[] } | undefined> {
    await this.settled()
    if (this.failed) throw new Error('photo unreadable')
    const added = this.added()
    if (added.length === 0 && sameIds(this.ids, stored)) return undefined
    return { photoIds: [...this.ids], added }
  }

  /** Drops every photo, and those still being resized. */
  reset(): void {
    this.#generation++
    this.#last = Promise.resolve()
    this.ids = []
    this.pending = {}
    this.processing = 0
    this.failed = false
  }
}
