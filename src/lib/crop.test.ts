import { describe, expect, it } from 'vitest'
import { cropPixels, dragCrop, fitCrop, fitWithin, FULL_CROP, isFullCrop, MIN_CROP, rotateCrop, sameCrop, turnedSize, type Crop } from './crop'

const crop = (x: number, y: number, width: number, height: number, rotation: Crop['rotation'] = 0): Crop => ({ x, y, width, height, rotation })

function close(got: Crop, want: Crop) {
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(got[key], key).toBeCloseTo(want[key])
  expect(got.rotation).toBe(want.rotation)
}

describe('isFullCrop', () => {
  it('is true for the whole image', () => expect(isFullCrop(FULL_CROP)).toBe(true))
  it('is false once turned', () => expect(isFullCrop({ ...FULL_CROP, rotation: 90 })).toBe(false))
  it('is false once cropped', () => expect(isFullCrop(crop(0, 0, 0.5, 1))).toBe(false))
})

describe('rotateCrop', () => {
  it('turns the top-left quarter to the top-right', () => close(rotateCrop(crop(0, 0, 0.5, 0.5)), crop(0.5, 0, 0.5, 0.5, 90)))
  it('turns a wide strip at the bottom into a tall one on the left', () => close(rotateCrop(crop(0, 0.8, 1, 0.2)), crop(0, 0, 0.2, 1, 90)))
  it('comes back after four turns', () => {
    const c = crop(0.1, 0.2, 0.3, 0.4)
    close(rotateCrop(rotateCrop(rotateCrop(rotateCrop(c)))), c)
  })
})

describe('dragCrop', () => {
  const c = crop(0.2, 0.2, 0.5, 0.5)
  const cases = [
    { name: 'moves inside the image', handle: 'move' as const, dx: 0.1, dy: -0.1, want: crop(0.3, 0.1, 0.5, 0.5) },
    { name: 'stops a move at the edges', handle: 'move' as const, dx: 1, dy: -1, want: crop(0.5, 0, 0.5, 0.5) },
    { name: 'drags the top-left corner', handle: 'nw' as const, dx: -0.1, dy: 0.1, want: crop(0.1, 0.3, 0.6, 0.4) },
    { name: 'drags the bottom-right corner to the edge', handle: 'se' as const, dx: 1, dy: 1, want: crop(0.2, 0.2, 0.8, 0.8) },
    { name: 'drags the top-right corner', handle: 'ne' as const, dx: -0.2, dy: -0.5, want: crop(0.2, 0, 0.3, 0.7) },
    { name: 'drags the bottom-left corner', handle: 'sw' as const, dx: 0.1, dy: -0.1, want: crop(0.3, 0.2, 0.4, 0.4) },
    {
      name: 'keeps a minimum size',
      handle: 'nw' as const,
      dx: 1,
      dy: 1,
      want: crop(0.7 - MIN_CROP, 0.7 - MIN_CROP, MIN_CROP, MIN_CROP),
    },
  ]
  for (const t of cases) it(t.name, () => close(dragCrop(c, t.handle, t.dx, t.dy), t.want))
})

describe('fitCrop', () => {
  it('moves a rounding error back inside the image', () => expect(fitCrop(crop(-1e-17, -1.4e-17, 0.05, 0.05))).toEqual(crop(0, 0, 0.05, 0.05)))
  it('keeps the right and bottom edges inside', () => expect(fitCrop(crop(0.6, 0.5, 0.4 + 1e-16, 0.5))).toEqual(crop(0.6 - 1e-16, 0.5, 0.4 + 1e-16, 0.5)))
})

// The drags that once left y at -1.4e-17: a minimum-size rectangle at the top edge.
it('keeps every crop of a drag and rotate sequence inside the image', () => {
  let c = FULL_CROP
  c = dragCrop(c, 'ne', 0, 0.2)
  c = dragCrop(c, 'se', 0, -1)
  c = dragCrop(c, 'move', 0, -1)
  c = dragCrop(c, 'ne', 0, -1)
  for (let i = 0; i < 4; i++) {
    for (const key of ['x', 'y'] as const) expect(c[key], key).toBeGreaterThanOrEqual(0)
    expect(c.x + c.width).toBeLessThanOrEqual(1)
    expect(c.y + c.height).toBeLessThanOrEqual(1)
    c = rotateCrop(c)
  }
})

describe('cropPixels', () => {
  it('maps a crop of the unturned image', () => {
    expect(cropPixels(crop(0.25, 0.5, 0.5, 0.5), 400, 200)).toEqual({ sx: 100, sy: 100, sw: 200, sh: 100 })
  })
  it('maps a crop of the turned image', () => {
    expect(cropPixels(crop(0, 0, 0.5, 1, 90), 400, 200)).toEqual({ sx: 0, sy: 0, sw: 100, sh: 400 })
  })
  it('stays inside the image and at least one pixel', () => {
    expect(cropPixels(crop(0.999, 0.999, 0.001, 0.001), 100, 100)).toEqual({ sx: 99, sy: 99, sw: 1, sh: 1 })
  })
})

it('turnedSize swaps sides on quarter turns', () => {
  expect(turnedSize(4, 3, 90)).toEqual({ width: 3, height: 4 })
  expect(turnedSize(4, 3, 180)).toEqual({ width: 4, height: 3 })
})

describe('fitWithin', () => {
  it('scales the long side down', () => expect(fitWithin(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 }))
  it('scales a tall image down', () => expect(fitWithin(1000, 3000, 1568)).toEqual({ width: 523, height: 1568 }))
  it('never scales up', () => expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 }))
})

it('sameCrop compares every field', () => {
  expect(sameCrop(crop(0, 0, 1, 1), FULL_CROP)).toBe(true)
  expect(sameCrop(crop(0, 0, 1, 1, 90), FULL_CROP)).toBe(false)
  expect(sameCrop(crop(0.1, 0, 0.9, 1), FULL_CROP)).toBe(false)
})
