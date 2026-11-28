import { beforeEach, describe, expect, it } from 'vitest'
import { NO_AGING } from './aging'
import { windowText } from './labels'
import { settings } from './settings.svelte'
import type { Aging } from './types'

beforeEach(() => {
  settings.locale = 'en'
})

describe('windowText', () => {
  const cases: { name: string; aging: Partial<Aging>; unit: 'C' | 'F'; want: string }[] = [
    { name: 'nothing', aging: {}, unit: 'C', want: '' },
    {
      name: 'everything',
      aging: { drinkFrom: 2024, peakFrom: 2026, peakUntil: 2030, drinkUntil: 2035, servingMinC: 14, servingMaxC: 16, decantMinutes: 30 },
      unit: 'C',
      want: '2024–2035 · peak 2026–2030 · 14–16 °C · Decant 30 min',
    },
    { name: 'peak only', aging: { peakFrom: 2026, peakUntil: 2030 }, unit: 'C', want: 'peak 2026–2030' },
    { name: 'peak without drinking bounds', aging: { peakFrom: 2028, peakUntil: 2035 }, unit: 'C', want: 'peak 2028–2035' },
    { name: 'peak with drinking bounds', aging: { drinkFrom: 2028, peakFrom: 2028, peakUntil: 2035, drinkUntil: 2035 }, unit: 'C', want: '2028–2035 · peak 2028–2035' },
    { name: 'open end', aging: { drinkFrom: 2024 }, unit: 'C', want: '2024–…' },
    { name: 'no decanting', aging: { decantMinutes: 0 }, unit: 'C', want: 'No decanting' },
    { name: 'serving in Fahrenheit', aging: { servingMinC: 14, servingMaxC: 16 }, unit: 'F', want: '57–61 °F' },
  ]
  it.each(cases)('$name', ({ aging, unit, want }) => {
    expect(windowText({ ...NO_AGING, ...aging }, unit)).toBe(want)
  })
})
