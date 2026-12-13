import { getPhoto } from './db'
import { downloadFile } from './download'
import { readJpeg, type Jpeg } from './pdf'
import { processPhoto } from './photo'

/** A stored photo as a JPEG to embed, re-encoded when it is in another format; null when it cannot be read. */
export async function photoJpeg(id: string | undefined): Promise<Jpeg | null> {
  if (!id) return null
  try {
    const photo = await getPhoto(id)
    if (!photo) return null
    const stored = readJpeg(new Uint8Array(await photo.blob.arrayBuffer()))
    if (stored) return stored
    const encoded = await processPhoto(new File([photo.blob], 'photo'))
    return readJpeg(new Uint8Array(await encoded.arrayBuffer()))
  } catch {
    // The sheet is still worth sharing without its photo.
    return null
  }
}

/** Opens the system share sheet with `file`, or downloads it where files cannot be shared. */
export async function shareFile(file: File): Promise<void> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      // Refused, e.g. after the tap's user activation expired: download instead.
    }
  }
  downloadFile(file.name, file)
}
