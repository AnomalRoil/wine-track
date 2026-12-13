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

/**
 * Reads the text of a wine's stored photos that have none yet, in one request, when an API key
 * is set. One run per wine at a time; a call during a run starts another once it ends. A failure
 * leaves the texts absent, for the next call to retry.
 */
export async function transcribeWine(wineId: string): Promise<void> {
  if (!hasApiKey()) return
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
    const unread = photos.filter((p): p is Photo => p !== undefined && p.text === undefined)
    if (unread.length === 0) return
    const images = await Promise.all(unread.map((p) => labelBase64(p.blob)))
    const result = await transcribePhotos(settings, settings.model, images)
    const texts = result.ok && alignTexts(unread.map((p) => p.id), result.data.texts)
    if (texts) await savePhotoTexts(texts, { since, fill: true })
  } catch {
    // An unreadable photo or database: the texts stay absent and the next call retries.
  } finally {
    running.delete(wineId)
  }
  if (again.delete(wineId)) await transcribeWine(wineId)
}
