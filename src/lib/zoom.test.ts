import { describe, expect, it } from 'vitest'
import { clampView, DOUBLE_TAP_ZOOM, fitSize, MAX_ZOOM, pinchView, swipeStep, toggleZoom, UNZOOMED } from './zoom'

const box = { width: 400, height: 800 }
const fitted = { width: 400, height: 300 }

describe('fitSize', () => {
  it('fits a wide image to the box width', () => expect(fitSize({ width: 2000, height: 1500 }, box)).toEqual(fitted))
  it('fits a tall image to the box height', () => expect(fitSize({ width: 1000, height: 4000 }, box)).toEqual({ width: 200, height: 800 }))
  it('falls back to the box for an unknown size', () => expect(fitSize({ width: 0, height: 0 }, box)).toEqual(box))
})

describe('clampView', () => {
  const cases = [
    { name: 'centers an unzoomed image', view: { scale: 1, x: 50, y: 50 }, want: UNZOOMED },
    { name: 'keeps the scale at least 1', view: { scale: 0.5, x: 0, y: 0 }, want: UNZOOMED },
    { name: 'caps the scale', view: { scale: 20, x: 0, y: 0 }, want: { scale: MAX_ZOOM, x: 0, y: 0 } },
    // At 2×: 800 × 600 in a 400 × 800 box moves 200 px sideways and not at all up or down.
    { name: 'stops panning at the image edge', view: { scale: 2, x: 500, y: 100 }, want: { scale: 2, x: 200, y: 0 } },
    { name: 'keeps a pan inside the edges', view: { scale: 2, x: -120, y: 0 }, want: { scale: 2, x: -120, y: 0 } },
  ]
  for (const c of cases) it(c.name, () => expect(clampView(c.view, fitted, box)).toEqual(c.want))
})

describe('pinchView', () => {
  it('keeps the point under the fingers', () => {
    const got = pinchView(UNZOOMED, { x: 100, y: 0 }, { x: 100, y: 0 }, 2, fitted, box)
    expect(got).toEqual({ scale: 2, x: -100, y: 0 })
  })
  it('follows the fingers as they move', () => {
    const got = pinchView({ scale: 2, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 50, y: 0 }, 1, fitted, box)
    expect(got).toEqual({ scale: 2, x: 50, y: 0 })
  })
  it('does not shrink below the fitted size', () => {
    expect(pinchView({ scale: 2, x: 100, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0.1, fitted, box)).toEqual(UNZOOMED)
  })
})

describe('toggleZoom', () => {
  it('zooms in on the tapped point', () => {
    const got = toggleZoom(UNZOOMED, { x: 40, y: 0 }, fitted, box)
    expect(got.scale).toBe(DOUBLE_TAP_ZOOM)
    expect(got.x).toBeCloseTo(40 - 40 * DOUBLE_TAP_ZOOM)
  })
  it('zooms out when zoomed', () => expect(toggleZoom({ scale: 3, x: 10, y: 10 }, { x: 0, y: 0 }, fitted, box)).toEqual(UNZOOMED))
})

describe('swipeStep', () => {
  const cases = [
    { name: 'goes to the next photo on a left swipe', dx: -120, dy: 10, want: 1 },
    { name: 'goes to the previous photo on a right swipe', dx: 120, dy: 0, want: -1 },
    { name: 'stays on a short drag', dx: -40, dy: 0, want: 0 },
    { name: 'stays on a mostly vertical drag', dx: -120, dy: 200, want: 0 },
  ]
  for (const c of cases) it(c.name, () => expect(swipeStep(c.dx, c.dy, 400)).toBe(c.want))
})
