const MAX_DIMENSION = 1200
const JPEG_QUALITY = 0.8
const THUMB_SIZE = 192
const THUMB_QUALITY = 0.7

interface DrawRect {
  sx: number
  sy: number
  sw: number
  sh: number
  dw: number
  dh: number
}

async function renderJpeg(source: Blob, quality: number, layout: (width: number, height: number) => DrawRect): Promise<Blob> {
  const bitmap = await createImageBitmap(source)
  try {
    const { sx, sy, sw, sh, dw, dh } = layout(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = dw
    canvas.height = dh
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context unavailable')
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('JPEG encoding failed')
    return blob
  } finally {
    bitmap.close()
  }
}

/**
 * Decodes a captured photo (EXIF orientation applied by the browser) and
 * downscales it in a single step to a JPEG no larger than 1200px.
 */
export function processPhoto(file: File): Promise<Blob> {
  return renderJpeg(file, JPEG_QUALITY, (w, h) => {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(w, h))
    return { sx: 0, sy: 0, sw: w, sh: h, dw: Math.round(w * scale), dh: Math.round(h * scale) }
  })
}

/** Square center-crop thumbnail for list icons, small enough to store per wine. */
export function makeThumb(photo: Blob): Promise<Blob> {
  return renderJpeg(photo, THUMB_QUALITY, (w, h) => {
    const side = Math.min(w, h)
    return { sx: (w - side) / 2, sy: (h - side) / 2, sw: side, sh: side, dw: THUMB_SIZE, dh: THUMB_SIZE }
  })
}

/** Returns the raw base64 payload, without the data-URL prefix. */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',', 2)[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export function base64ToBlob(data: string, mediaType: string): Blob {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: mediaType })
}
