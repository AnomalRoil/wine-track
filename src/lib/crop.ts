export const ROTATIONS = [0, 90, 180, 270] as const
/** Clockwise quarter turns, in degrees. */
export type Rotation = (typeof ROTATIONS)[number]

/**
 * A rectangle kept from an image turned clockwise by `rotation`. Position and size are
 * fractions of the turned image, so they hold at any resolution.
 */
export interface Crop {
  x: number
  y: number
  width: number
  height: number
  rotation: Rotation
}

export const FULL_CROP: Crop = { x: 0, y: 0, width: 1, height: 1, rotation: 0 }

/** Smallest side of a crop, as a fraction of the image. */
export const MIN_CROP = 0.05

/** True when the crop keeps the whole image unturned, so the original serves as is. */
export function isFullCrop(c: Crop): boolean {
  return c.rotation === 0 && c.x === 0 && c.y === 0 && c.width === 1 && c.height === 1
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** `c` moved and shrunk inside the image, undoing rounding such as a y of -1e-17. */
export function fitCrop(c: Crop): Crop {
  const width = clamp(c.width, 0, 1)
  const height = clamp(c.height, 0, 1)
  return { x: clamp(c.x, 0, 1 - width), y: clamp(c.y, 0, 1 - height), width, height, rotation: c.rotation }
}

/** Turns the image a quarter clockwise; the kept rectangle turns with it. */
export function rotateCrop(c: Crop): Crop {
  return fitCrop({
    x: 1 - c.y - c.height,
    y: c.x,
    width: c.height,
    height: c.width,
    rotation: ((c.rotation + 90) % 360) as Rotation,
  })
}

/** A corner handle, or the whole rectangle. */
export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'move'

/** The crop after dragging `handle` by `dx`, `dy` fractions of the image, kept inside it. */
export function dragCrop(c: Crop, handle: Handle, dx: number, dy: number): Crop {
  if (handle === 'move') {
    return fitCrop({ ...c, x: c.x + dx, y: c.y + dy })
  }
  let [left, top, right, bottom] = [c.x, c.y, c.x + c.width, c.y + c.height]
  if (handle === 'nw' || handle === 'sw') left = clamp(left + dx, 0, right - MIN_CROP)
  else right = clamp(right + dx, left + MIN_CROP, 1)
  if (handle === 'nw' || handle === 'ne') top = clamp(top + dy, 0, bottom - MIN_CROP)
  else bottom = clamp(bottom + dy, top + MIN_CROP, 1)
  return fitCrop({ x: left, y: top, width: right - left, height: bottom - top, rotation: c.rotation })
}

/** Size of a `width` × `height` image turned by `rotation`. */
export function turnedSize(width: number, height: number, rotation: Rotation): { width: number; height: number } {
  return rotation % 180 === 0 ? { width, height } : { width: height, height: width }
}

/** The crop in pixels of the turned image, for an original of `width` × `height`. */
export function cropPixels(c: Crop, width: number, height: number): { sx: number; sy: number; sw: number; sh: number } {
  const turned = turnedSize(width, height, c.rotation)
  const sx = Math.min(turned.width - 1, Math.round(c.x * turned.width))
  const sy = Math.min(turned.height - 1, Math.round(c.y * turned.height))
  return {
    sx,
    sy,
    sw: Math.max(1, Math.min(turned.width - sx, Math.round(c.width * turned.width))),
    sh: Math.max(1, Math.min(turned.height - sy, Math.round(c.height * turned.height))),
  }
}

/** `width` × `height` scaled down, never up, so its long side is at most `max`. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

export function sameCrop(a: Crop, b: Crop): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.rotation === b.rotation
}
