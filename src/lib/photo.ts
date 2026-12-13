import { cropPixels, fitCrop, fitWithin, isFullCrop, turnedSize, type Crop } from './crop'
import type { Photo } from './types'

/** Long side of stored photos: enough to read label text once zoomed. */
const MAX_DIMENSION = 2048
/** Long side of images sent to Claude, which scales larger ones down anyway. */
const LABEL_DIMENSION = 1568
const JPEG_QUALITY = 0.8
const THUMB_SIZE = 192
const THUMB_QUALITY = 0.7

interface Plan {
  width: number
  height: number
  draw: (ctx: CanvasRenderingContext2D, bitmap: ImageBitmap) => void
}

async function renderJpeg(source: Blob, quality: number, plan: (width: number, height: number) => Plan): Promise<Blob> {
  const bitmap = await createImageBitmap(source)
  try {
    const { width, height, draw } = plan(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas 2d context unavailable')
    draw(ctx, bitmap)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('JPEG encoding failed')
    return blob
  } finally {
    bitmap.close()
  }
}

/** Draws the whole image scaled so its long side is at most `max`. */
function scaled(max: number) {
  return (w: number, h: number): Plan => {
    const { width, height } = fitWithin(w, h, max)
    return { width, height, draw: (ctx, bitmap) => ctx.drawImage(bitmap, 0, 0, width, height) }
  }
}

/**
 * Decodes a captured photo (EXIF orientation applied by the browser) and
 * downscales it in a single step to a JPEG no larger than 2048px.
 */
export function processPhoto(file: File): Promise<Blob> {
  return renderJpeg(file, JPEG_QUALITY, scaled(MAX_DIMENSION))
}

/** Square center-crop thumbnail for list icons, small enough to store per wine. */
export function makeThumb(photo: Blob): Promise<Blob> {
  return renderJpeg(photo, THUMB_QUALITY, (w, h) => {
    const side = Math.min(w, h)
    return {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      draw: (ctx, bitmap) => ctx.drawImage(bitmap, (w - side) / 2, (h - side) / 2, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE),
    }
  })
}

/** The part of `image` that `crop` keeps, turned as it says, no larger than 2048px. */
export function renderCrop(image: Blob, crop: Crop): Promise<Blob> {
  return renderJpeg(image, JPEG_QUALITY, (w, h) => {
    const turned = turnedSize(w, h, crop.rotation)
    const { sx, sy, sw, sh } = cropPixels(crop, w, h)
    const { width, height } = fitWithin(sw, sh, MAX_DIMENSION)
    return {
      width,
      height,
      draw: (ctx, bitmap) => {
        ctx.scale(width / sw, height / sh)
        ctx.translate(turned.width / 2 - sx, turned.height / 2 - sy)
        ctx.rotate((crop.rotation * Math.PI) / 180)
        ctx.drawImage(bitmap, -w / 2, -h / 2)
      },
    }
  })
}

/**
 * `photo` with `crop` applied to its original, under a new id so every view showing the
 * old image reloads. A crop of the whole unturned image gives back the original alone.
 */
export async function cropPhoto(photo: Photo, asked: Crop): Promise<Photo> {
  const crop = fitCrop(asked)
  const original = photo.original ?? photo.blob
  const id = crypto.randomUUID()
  // The crop shows the same label: its text is kept, not read again.
  const text = photo.text === undefined ? {} : { text: photo.text }
  if (isFullCrop(crop)) return { id, blob: original, thumb: await makeThumb(original), ...text }
  const blob = await renderCrop(original, crop)
  return { id, blob, thumb: await makeThumb(blob), original, crop, ...text }
}

/** A JPEG of `photo` small enough for label extraction, as raw base64. */
export async function labelBase64(photo: Blob): Promise<string> {
  return blobToBase64(await renderJpeg(photo, JPEG_QUALITY, scaled(LABEL_DIMENSION)))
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
