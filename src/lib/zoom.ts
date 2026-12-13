/** How a zoomed image sits in its box: `scale` times its fitted size, moved by x, y pixels from the center. */
export interface View {
  scale: number
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export const UNZOOMED: View = { scale: 1, x: 0, y: 0 }
export const MAX_ZOOM = 6
export const DOUBLE_TAP_ZOOM = 2.5
/** Share of the box width a swipe has to travel to change photo. */
const SWIPE_SHARE = 0.18

/** Size of an image shown whole in `box`, keeping its proportions. */
export function fitSize(image: Size, box: Size): Size {
  if (image.width <= 0 || image.height <= 0) return box
  const scale = Math.min(box.width / image.width, box.height / image.height)
  return { width: image.width * scale, height: image.height * scale }
}

/** `view` with its scale in range and moved back so the image covers the box wherever it is larger. */
export function clampView(view: View, fitted: Size, box: Size): View {
  const scale = Math.min(MAX_ZOOM, Math.max(1, view.scale))
  const maxX = Math.max(0, (fitted.width * scale - box.width) / 2)
  const maxY = Math.max(0, (fitted.height * scale - box.height) / 2)
  return { scale, x: Math.min(maxX, Math.max(-maxX, view.x)), y: Math.min(maxY, Math.max(-maxY, view.y)) }
}

/**
 * The view after a pinch that started at `start` with its center at `from`, now at `to`
 * and `ratio` times the starting finger distance. Points are relative to the box center;
 * the image point under the fingers stays under them.
 */
export function pinchView(start: View, from: Point, to: Point, ratio: number, fitted: Size, box: Size): View {
  const scale = Math.min(MAX_ZOOM, Math.max(1, start.scale * ratio))
  const k = scale / start.scale
  return clampView({ scale, x: to.x - (from.x - start.x) * k, y: to.y - (from.y - start.y) * k }, fitted, box)
}

/** Double tap: zooms in on `at`, relative to the box center, or back out when zoomed. */
export function toggleZoom(view: View, at: Point, fitted: Size, box: Size): View {
  if (view.scale > 1) return UNZOOMED
  return pinchView(view, at, at, DOUBLE_TAP_ZOOM / view.scale, fitted, box)
}

/** 1 to show the next photo, -1 the previous, 0 to stay, after a horizontal drag of `dx`, `dy` in a box `width` wide. */
export function swipeStep(dx: number, dy: number, width: number): -1 | 0 | 1 {
  if (Math.abs(dx) < width * SWIPE_SHARE || Math.abs(dx) < Math.abs(dy)) return 0
  return dx < 0 ? 1 : -1
}
