import { enteringPhase } from './aging'
import { addDays, addYears, thisYear, today } from './date'
import { bottlesOf, type Stock } from './stock'
import type { Wine } from './types'

export { addDays, addYears, thisYear, today }

export interface DueItem {
  wine: Wine
  /** "YYYY-MM-DD" */
  date: string
  overdue: boolean
  /** Set when the wine joins the list by reaching peak or decline this year; `date` is then today. */
  entering?: 'peak' | 'decline'
}

export const DRINK_HORIZON_DAYS = 183
const TASTE_HORIZON_DAYS = 30

/**
 * Wines whose drink-by or taste-again date falls within the horizon of `today`,
 * plus wines entering their peak or decline this year. Only wines with bottles in
 * `stock` are due for drinking; any wine can be due for tasting again.
 */
export function computeDue(wines: Wine[], stock: Stock, today: string): { drinkSoon: DueItem[]; tasteAgain: DueItem[] } {
  const drinkLimit = addDays(today, DRINK_HORIZON_DAYS)
  const tasteLimit = addDays(today, TASTE_HORIZON_DAYS)
  const drinkSoon: DueItem[] = []
  const tasteAgain: DueItem[] = []
  const year = Number(today.slice(0, 4))
  for (const wine of wines) {
    if (bottlesOf(stock, wine.id) > 0) {
      const entering = enteringPhase(wine, year)
      // Dated today: it sorts after overdue bottles and the calendar event is not in the past.
      if (entering) drinkSoon.push({ wine, date: today, overdue: false, entering })
      if (wine.drinkBy && wine.drinkBy <= drinkLimit) {
        drinkSoon.push({ wine, date: wine.drinkBy, overdue: wine.drinkBy < today })
      }
    }
    if (wine.tasteAgainOn && wine.tasteAgainOn <= tasteLimit) {
      tasteAgain.push({ wine, date: wine.tasteAgainOn, overdue: wine.tasteAgainOn < today })
    }
  }
  const byDate = (a: DueItem, b: DueItem) => a.date.localeCompare(b.date)
  return { drinkSoon: drinkSoon.sort(byDate), tasteAgain: tasteAgain.sort(byDate) }
}
