import type { Movement, Tasting } from './types'

/**
 * Bottles per cellar, per wine. Cellars with no bottles left are omitted, but a wine
 * keeps its entry once it has any movement, so `stock.has(id)` means "ever stocked".
 */
export type Stock = Map<string, Map<string, number>>

export function computeStock(movements: Movement[]): Stock {
  const stock: Stock = new Map()
  const bump = (wineId: string, cellarId: string, delta: number) => {
    let cellars = stock.get(wineId)
    if (!cellars) stock.set(wineId, (cellars = new Map()))
    const n = (cellars.get(cellarId) ?? 0) + delta
    if (n === 0) cellars.delete(cellarId)
    else cellars.set(cellarId, n)
  }
  for (const m of movements) {
    switch (m.kind) {
      case 'add':
        bump(m.wineId, m.cellarId, m.quantity)
        break
      case 'transfer':
        bump(m.wineId, m.cellarId, -m.quantity)
        if (m.toCellarId) bump(m.wineId, m.toCellarId, m.quantity)
        break
      default:
        bump(m.wineId, m.cellarId, -m.quantity)
    }
  }
  return stock
}

/** Ids of wines with a tasting and no movement. Ids of deleted wines may appear. */
export function tastedOnly(stock: Stock, tastings: Tasting[]): Set<string> {
  const ids = new Set<string>()
  for (const t of tastings) if (!stock.has(t.wineId)) ids.add(t.wineId)
  return ids
}

export function bottlesOf(stock: Stock, wineId: string, cellarId?: string): number {
  const cellars = stock.get(wineId)
  if (!cellars) return 0
  if (cellarId !== undefined) return cellars.get(cellarId) ?? 0
  let total = 0
  for (const n of cellars.values()) total += n
  return total
}

/** Bottles in `cellarId`, all wines together; wines below zero there count as none. */
export function cellarBottles(stock: Stock, cellarId: string): number {
  let n = 0
  for (const cellars of stock.values()) n += Math.max(0, cellars.get(cellarId) ?? 0)
  return n
}

/** Whether recording `movements` leaves every cellar they take bottles from at zero or more. */
export function withinStock(stock: Stock, movements: Movement[]): boolean {
  const taken = new Map<string, Map<string, number>>()
  for (const m of movements) {
    if (m.kind === 'add') continue
    const cellars = taken.get(m.wineId) ?? new Map<string, number>()
    cellars.set(m.cellarId, (cellars.get(m.cellarId) ?? 0) + m.quantity)
    taken.set(m.wineId, cellars)
  }
  for (const [wineId, cellars] of taken)
    for (const [cellarId, n] of cellars) if (bottlesOf(stock, wineId, cellarId) < n) return false
  return true
}

/** Whether `movements` name only stored wines and cellars and leave every cellar at zero or more. */
export function canRecord(stock: Stock, movements: Movement[], wineIds: Set<string>, cellarIds: Set<string>): boolean {
  const known = (m: Movement) =>
    wineIds.has(m.wineId) && cellarIds.has(m.cellarId) && (m.toCellarId === null || cellarIds.has(m.toCellarId))
  return movements.every(known) && withinStock(stock, movements)
}

/**
 * The latest addition of a wine by date; null when it has none. Movements keep no recording
 * order across reloads, so same-day additions are ranked by id to give the same answer every session.
 */
export function latestAddition(movements: Movement[], wineId: string): Movement | null {
  let latest: Movement | null = null
  for (const m of movements) {
    if (m.wineId !== wineId || m.kind !== 'add') continue
    if (!latest || m.date > latest.date || (m.date === latest.date && m.id > latest.id)) latest = m
  }
  return latest
}

/** Average price paid per bottle across priced additions, or null if none is priced. */
export function averageBuyPrice(movements: Movement[], wineId: string): number | null {
  let bottles = 0
  let spent = 0
  for (const m of movements) {
    if (m.wineId !== wineId || m.kind !== 'add' || m.unitPrice === null) continue
    bottles += m.quantity
    spent += m.quantity * m.unitPrice
  }
  return bottles > 0 ? spent / bottles : null
}

/** Average buy price for every wine with at least one priced addition. */
export function averageBuyPrices(movements: Movement[]): Map<string, number> {
  const totals = new Map<string, { bottles: number; spent: number }>()
  for (const m of movements) {
    if (m.kind !== 'add' || m.unitPrice === null) continue
    const t = totals.get(m.wineId) ?? { bottles: 0, spent: 0 }
    t.bottles += m.quantity
    t.spent += m.quantity * m.unitPrice
    totals.set(m.wineId, t)
  }
  const prices = new Map<string, number>()
  for (const [wineId, t] of totals) if (t.bottles > 0) prices.set(wineId, t.spent / t.bottles)
  return prices
}

/** Whether cellar `id` can be deleted with its bottles going to `targetId`: another cellar remains and both still exist. */
export function canRemoveCellar(cellarIds: string[], id: string, targetId: string | null): boolean {
  if (cellarIds.length < 2 || !cellarIds.includes(id)) return false
  return targetId === null || (targetId !== id && cellarIds.includes(targetId))
}

/**
 * Movements that empty `cellarId`, either by transferring every wine to
 * `targetId` or, when it is null, by recording a stock adjustment.
 */
export function emptyCellar(
  stock: Stock,
  cellarId: string,
  targetId: string | null,
  date: string,
  newId: () => string,
): Movement[] {
  const out: Movement[] = []
  for (const [wineId, cellars] of stock) {
    const quantity = cellars.get(cellarId)
    if (!quantity || quantity < 0) continue
    out.push({
      id: newId(),
      wineId,
      date,
      kind: targetId ? 'transfer' : 'adjust',
      quantity,
      cellarId,
      toCellarId: targetId,
      unitPrice: null,
      place: '',
      note: '',
    })
  }
  return out
}
