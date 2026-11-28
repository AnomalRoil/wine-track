import { describe, expect, it } from 'vitest'
import { byRecency, MAX_TOUCHES, mergeTouches, parseTouches, touch, type Touches } from './recent'
import { makeMovement as mv, makeWine } from './testing'
import type { Movement } from './types'

const day = (date: string) => new Date(`${date}T00:00:00`).getTime()

describe('byRecency', () => {
  const a = makeWine({ id: 'a', name: 'Alpha', createdAt: day('2026-01-01') })
  const b = makeWine({ id: 'b', name: 'Beta', createdAt: day('2026-02-01') })
  const c = makeWine({ id: 'c', name: '', producer: 'Gamma', createdAt: day('2026-03-01') })
  const items = [a, b, c].map((wine) => ({ wine, n: 1 }))
  const cases: { name: string; movements?: Movement[]; touches?: Touches; want: string[] }[] = [
    { name: 'newest creation first', want: ['c', 'b', 'a'] },
    {
      name: 'latest movement in the cellar',
      movements: [mv({ id: '1', wineId: 'a', date: '2026-04-01', cellarId: 'home' })],
      want: ['a', 'c', 'b'],
    },
    {
      name: 'transfer into the cellar',
      movements: [mv({ id: '1', wineId: 'a', kind: 'transfer', date: '2026-04-01', cellarId: 'cave', toCellarId: 'home' })],
      want: ['a', 'c', 'b'],
    },
    {
      name: 'movement in another cellar ignored',
      movements: [mv({ id: '1', wineId: 'a', date: '2026-04-01', cellarId: 'cave' })],
      want: ['c', 'b', 'a'],
    },
    {
      name: 'older movement does not lower recency',
      movements: [mv({ id: '1', wineId: 'c', date: '2025-01-01', cellarId: 'home' })],
      want: ['c', 'b', 'a'],
    },
    {
      name: 'future movement ignored',
      movements: [mv({ id: '1', wineId: 'a', date: '2026-12-01', cellarId: 'home' })],
      touches: { b: day('2026-05-01') },
      want: ['b', 'c', 'a'],
    },
    {
      name: 'past movement kept beside a future one',
      movements: [
        mv({ id: '1', wineId: 'a', date: '2026-04-01', cellarId: 'home' }),
        mv({ id: '2', wineId: 'a', date: '2026-12-01', cellarId: 'home' }),
      ],
      want: ['a', 'c', 'b'],
    },
    { name: 'touch', touches: { b: day('2026-05-01') }, want: ['b', 'c', 'a'] },
    { name: 'ties by name', touches: { a: day('2026-05-01'), b: day('2026-05-01'), c: day('2026-05-01') }, want: ['a', 'b', 'c'] },
  ]
  for (const tc of cases) {
    it(tc.name, () => {
      const got = byRecency(items, tc.movements ?? [], 'home', tc.touches ?? {}, day('2026-06-01')).map((i) => i.wine.id)
      expect(got).toEqual(tc.want)
    })
  }
})

describe('parseTouches', () => {
  const cases = [
    { name: 'missing', raw: null, want: {} },
    { name: 'corrupt', raw: '{not json', want: {} },
    { name: 'array', raw: '[1,2]', want: {} },
    { name: 'number', raw: '5', want: {} },
    { name: 'bad entries dropped', raw: '{"a":1,"b":"x","c":null}', want: { a: 1 } },
    { name: 'valid', raw: '{"a":1,"b":2}', want: { a: 1, b: 2 } },
  ]
  for (const tc of cases) {
    it(tc.name, () => {
      expect(parseTouches(tc.raw)).toEqual(tc.want)
    })
  }

  it('keeps the latest when over the limit', () => {
    const stored = Object.fromEntries(Array.from({ length: MAX_TOUCHES + 5 }, (_, i) => [`w${i}`, i]))
    const got = parseTouches(JSON.stringify(stored))
    expect(Object.keys(got)).toHaveLength(MAX_TOUCHES)
    expect(got.w0).toBeUndefined()
    expect(got[`w${MAX_TOUCHES + 4}`]).toBe(MAX_TOUCHES + 4)
  })
})

describe('touch', () => {
  it('sets the time without changing its input', () => {
    const before = { a: 1 }
    expect(touch(before, 'b', 2)).toEqual({ a: 1, b: 2 })
    expect(before).toEqual({ a: 1 })
  })

  it('drops the oldest past the limit', () => {
    let touches: Touches = {}
    for (let i = 0; i <= MAX_TOUCHES; i++) touches = touch(touches, `w${i}`, i + 1)
    expect(Object.keys(touches)).toHaveLength(MAX_TOUCHES)
    expect(touches.w0).toBeUndefined()
  })
})

describe('mergeTouches', () => {
  const cases: { name: string; a: Touches; b: Touches; want: Touches }[] = [
    { name: 'disjoint', a: { x: 1 }, b: { y: 2 }, want: { x: 1, y: 2 } },
    { name: 'keeps the later', a: { x: 3, y: 1 }, b: { x: 2, y: 4 }, want: { x: 3, y: 4 } },
    { name: 'empty', a: {}, b: {}, want: {} },
  ]
  for (const tc of cases) {
    it(tc.name, () => {
      expect(mergeTouches(tc.a, tc.b)).toEqual(tc.want)
    })
  }

  it('keeps the latest past the limit', () => {
    const a = Object.fromEntries(Array.from({ length: MAX_TOUCHES }, (_, i) => [`a${i}`, i + 10]))
    const got = mergeTouches(a, { old: 1 })
    expect(Object.keys(got)).toHaveLength(MAX_TOUCHES)
    expect(got.old).toBeUndefined()
  })

  it('keeps the same tied entries in either order', () => {
    const tied = (prefix: string) => Object.fromEntries(Array.from({ length: MAX_TOUCHES }, (_, i) => [`${prefix}${i}`, 1]))
    const a = tied('a')
    const b = tied('b')
    expect(mergeTouches(a, b)).toEqual(mergeTouches(b, a))
  })
})
