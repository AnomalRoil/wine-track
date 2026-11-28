import type { Movement, Wine } from './types'

/** When each wine was last picked, placed or changed on this device, in ms, by wine id. */
export type Touches = Record<string, number>

export const MAX_TOUCHES = 200

/** Touches stored as JSON; anything unreadable is dropped. */
export function parseTouches(raw: string | null): Touches {
  let stored: unknown
  try {
    stored = JSON.parse(raw ?? '{}')
  } catch {
    return {}
  }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const entries = Object.entries(stored).filter(([, at]) => typeof at === 'number' && Number.isFinite(at))
  return newest(Object.fromEntries(entries))
}

/** `touches` with `wineId` touched at `at`, keeping the MAX_TOUCHES latest. */
export function touch(touches: Touches, wineId: string, at: number): Touches {
  return newest({ ...touches, [wineId]: at })
}

/** Both sets of touches, keeping each wine's latest. */
export function mergeTouches(a: Touches, b: Touches): Touches {
  const merged = { ...a }
  for (const [id, at] of Object.entries(b)) if (!(merged[id] >= at)) merged[id] = at
  return newest(merged)
}

/** The MAX_TOUCHES latest, ties broken by id so every tab keeps the same ones. */
function newest(touches: Touches): Touches {
  const entries = Object.entries(touches)
  if (entries.length <= MAX_TOUCHES) return touches
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_TOUCHES))
}

/** Local midnight of a "YYYY-MM-DD" date, in ms. */
function dayStart(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

/** Latest movement date in or out of the cellar, by wine id. */
function lastMovements(movements: Movement[], cellarId: string): Map<string, string> {
  const last = new Map<string, string>()
  for (const m of movements) {
    if (m.cellarId !== cellarId && m.toCellarId !== cellarId) continue
    const seen = last.get(m.wineId)
    if (!seen || m.date > seen) last.set(m.wineId, m.date)
  }
  return last
}

/**
 * `items` most recent wine first: the latest of its creation, its last movement in `cellarId`
 * (dated at midnight, as movements carry no time, and ignored when after `now` so a planned
 * delivery does not pin a wine on top) and its touch. Ties sort by name.
 */
export function byRecency<T extends { wine: Wine }>(items: T[], movements: Movement[], cellarId: string, touches: Touches, now: number): T[] {
  const last = lastMovements(movements, cellarId)
  const recency = (wine: Wine) => {
    const date = last.get(wine.id)
    const moved = date ? dayStart(date) : 0
    return Math.max(wine.createdAt, moved <= now ? moved : 0, touches[wine.id] ?? 0)
  }
  const name = (wine: Wine) => wine.name || wine.producer
  return items
    .map((item) => ({ item, at: recency(item.wine) }))
    .sort((a, b) => b.at - a.at || name(a.item.wine).localeCompare(name(b.item.wine)))
    .map(({ item }) => item)
}
