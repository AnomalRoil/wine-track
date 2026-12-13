import { describe, expect, it } from 'vitest'
import { blankInput, inputStarted, type CaptureInput } from './captureInput'
import { emptySheet } from './tasting'
import type { Photo } from './types'

describe('inputStarted', () => {
  const date = '2026-12-13'
  const blank = blankInput(date)
  const cases: { name: string; input: CaptureInput; want: boolean }[] = [
    { name: 'blank', input: blank, want: false },
    { name: 'blank place and notes', input: { ...blank, place: ' ', notes: '\n' }, want: false },
    { name: 'producer', input: { ...blank, draft: { ...blank.draft, producer: 'Dauvissat' } }, want: true },
    { name: 'aging', input: { ...blank, aging: { ...blank.aging, drinkFrom: 2030 } }, want: true },
    { name: 'quantity', input: { ...blank, quantity: 3 }, want: true },
    { name: 'price', input: { ...blank, unitPrice: 20 }, want: true },
    { name: 'place', input: { ...blank, place: 'Caviste' }, want: true },
    { name: 'tasting date', input: { ...blank, tastingDate: '2026-12-01' }, want: true },
    { name: 'rating', input: { ...blank, rating: 4 }, want: true },
    { name: 'notes', input: { ...blank, notes: 'Saline' }, want: true },
    { name: 'tasting sheet', input: { ...blank, sheet: { ...emptySheet(), aromas: ['lemon'] } }, want: true },
    { name: 'sheet photo', input: { ...blank, sheetPhotos: { nose: {} as Photo } }, want: true },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(inputStarted(c.input, date)).toBe(c.want)
    })
  }
})
