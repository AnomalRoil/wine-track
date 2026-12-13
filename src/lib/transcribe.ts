import { getPhoto } from './db'
import { transcribePhotos } from './extract'
import { labelBase64 } from './photo'
import { alignTexts } from './photoText'
import { hasApiKey, settings } from './settings.svelte'
import { savePhotoTexts, store, storeGeneration } from './store.svelte'
import type { Photo } from './types'

const running = new Set<string>()
/** Wines whose photos changed while their transcription ran. */
const again = new Set<string>()
/** Photos whose answer was refused or unusable: a paid request would most likely fail again, so they wait for the next app start. */
const unreadable = new Set<string>()

/**
 * Reads the text of a wine's stored photos that have none yet, in one request, when an API key
 * is set and the device is online. One run per wine at a time; a call during a run starts another
 * once it ends. A failure leaves the texts absent: the next call retries after a network failure,
 * the next app start after a refused or unusable answer.
 */
export async function transcribeWine(wineId: string): Promise<void> {
  if (!hasApiKey() || !navigator.onLine) return
  if (running.has(wineId)) {
    again.add(wineId)
    return
  }
  const wine = store.wines.find((w) => w.id === wineId)
  if (!wine) return
  running.add(wineId)
  try {
    const since = storeGeneration()
    const photos = await Promise.all(wine.photoIds.map((id) => getPhoto(id)))
    const unread = photos.filter((p): p is Photo => p !== undefined && p.text === undefined && !unreadable.has(p.id))
    if (unread.length === 0) return
    const images = await Promise.all(unread.map((p) => labelBase64(p.blob)))
    const result = await transcribePhotos(settings, settings.model, images)
    const ids = unread.map((p) => p.id)
    const texts = result.ok && alignTexts(ids, result.data.texts)
    if (texts) await savePhotoTexts(texts, { since, fill: true })
    else if (result.ok || result.kind === 'refusal' || result.kind === 'unparseable') ids.forEach((id) => unreadable.add(id))
  } catch {
    // An unreadable photo or database: the texts stay absent and the next call retries.
  } finally {
    running.delete(wineId)
  }
  if (again.delete(wineId)) await transcribeWine(wineId)
}
