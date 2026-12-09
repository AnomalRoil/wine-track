import { getPhoto } from './db'
import { makeThumb } from './photo'
import { saveThumb, storeGeneration } from './store.svelte'
import type { Photo } from './types'

async function thumbOf(photo: Photo, since: number): Promise<Blob> {
  if (photo.thumb) return photo.thumb
  const thumb = await makeThumb(photo.blob)
  await saveThumb({ ...photo, thumb }, since)
  return thumb
}

/**
 * Reactive object URL for a stored photo. Reloads whenever `photoId()` changes,
 * optionally generating and caching a thumbnail, guards against stale async
 * resolves, and revokes every created object URL on change or teardown.
 */
export function usePhotoUrl(
  photoId: () => string | null | undefined,
  options: { thumb?: boolean } = {},
): { readonly url: string | null } {
  let url = $state<string | null>(null)

  $effect(() => {
    const id = photoId()
    url = null
    if (!id) return
    let cancelled = false
    let objectUrl: string | null = null
    const since = storeGeneration()
    const load = async () => {
      const photo = await getPhoto(id)
      if (cancelled || !photo) return
      const blob = options.thumb ? await thumbOf(photo, since) : photo.blob
      if (cancelled) return
      objectUrl = URL.createObjectURL(blob)
      url = objectUrl
    }
    load().catch(() => {})
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  })

  return {
    get url() {
      return url
    },
  }
}
