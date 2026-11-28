import { mergeTouches, parseTouches, touch, type Touches } from './recent'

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

// Other tabs and windows write the same key; follow them so neither drops the other's touches.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) recent.touches = mergeTouches(recent.touches, parseTouches(e.newValue))
  })

/** Marks wines as just picked, placed or changed. */
export function touchWines(...wineIds: string[]) {
  if (wineIds.length === 0) return
  const at = Date.now()
  let touches = mergeTouches(recent.touches, load())
  for (const id of wineIds) touches = touch(touches, id, at)
  recent.touches = touches
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(touches))
  } catch {
    // Order is a convenience: a full or missing storage keeps it in memory only.
  }
}
