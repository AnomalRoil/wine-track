import { parseTouches, touch, type Touches } from './recent'

const STORAGE_KEY = 'wine-track:recent'

function load(): Touches {
  try {
    return parseTouches(localStorage.getItem(STORAGE_KEY))
  } catch {
    return {}
  }
}

/** Device-local touches, read by the placement list to show recent wines first. */
export const recent = $state({ touches: load() })

/** Marks wines as just picked, placed or changed. */
export function touchWines(...wineIds: string[]) {
  const at = Date.now()
  for (const id of wineIds) recent.touches = touch(recent.touches, id, at)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(recent.touches))
  } catch {
    // Order is a convenience: a full or missing storage keeps it in memory only.
  }
}
