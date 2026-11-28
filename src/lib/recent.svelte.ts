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

// Other tabs and windows write the same key. Follow them, and save back what their write
// overwrote, so a touch survives two tabs saving at once; a write that adds nothing stops there.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return
    const theirs = parseTouches(e.newValue)
    recent.touches = mergeTouches(recent.touches, theirs)
    if (!sameTouches(recent.touches, theirs)) save(recent.touches)
  })

function sameTouches(a: Touches, b: Touches): boolean {
  const ids = Object.keys(a)
  return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id])
}

function save(touches: Touches) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(touches))
  } catch {
    // Order is a convenience: a full or missing storage keeps it in memory only.
  }
}

/** Marks wines as just picked, placed or changed. */
export function touchWines(...wineIds: string[]) {
  if (wineIds.length === 0) return
  const at = Date.now()
  let touches = mergeTouches(recent.touches, load())
  for (const id of wineIds) touches = touch(touches, id, at)
  recent.touches = touches
  save(touches)
}
