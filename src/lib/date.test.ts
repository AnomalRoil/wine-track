import { describe, expect, it } from 'vitest'
import { addDays, addMonths, addYears, ISO_DATE, thisYear, today } from './date'

describe('date helpers', () => {
  it('ISO_DATE matches YYYY-MM-DD only', () => {
    expect(ISO_DATE.test('2026-04-01')).toBe(true)
    expect(ISO_DATE.test('2026-4-1')).toBe(false)
    expect(ISO_DATE.test('2026/04/01')).toBe(false)
  })

  it('today returns an ISO date matching thisYear', () => {
    const t = today()
    expect(ISO_DATE.test(t)).toBe(true)
    expect(Number(t.slice(0, 4))).toBe(thisYear())
  })

  it.each([
    ['2026-01-30', 3, '2026-02-02'],
    ['2024-02-28', 1, '2024-02-29'],
    ['2026-03-01', -1, '2026-02-28'],
  ])('addDays(%s, %d) = %s', (d, n, want) => {
    expect(addDays(d, n)).toBe(want)
  })

  it.each([
    ['2026-03', 0, '2026-03'],
    ['2026-01', -1, '2025-12'],
    ['2025-12', 1, '2026-01'],
    ['2026-03', -14, '2025-01'],
  ])('addMonths(%s, %d) = %s', (m, n, want) => {
    expect(addMonths(m, n)).toBe(want)
  })

  it('addYears shifts the year', () => {
    expect(addYears('2026-05-10', 2)).toBe('2028-05-10')
    expect(addYears('2026-05-10', -1)).toBe('2025-05-10')
  })
})
