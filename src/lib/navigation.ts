/** History entries carry their depth, so a popstate tells back from forward. */
export interface Entry {
  depth: number
  /** Set once an entry was pushed over this one, so an entry lies ahead even after a reload. */
  next?: boolean
  /** Id of the overlay that owns this entry; the overlay closes when its entry is left. */
  overlay?: string
}

/**
 * Called when Back leaves an overlay's entry, to close it. `canStay` is true for a single Back
 * from the top overlay, which may return false to stay open, e.g. to keep a draft.
 */
export type OnBack = (canStay: boolean) => unknown

interface Overlay {
  id: string
  /** Null until its entry is pushed, which waits for a history move in flight. */
  depth: number | null
  onback: OnBack
}

/** Depth of the entry shown, and whether the last move went forward. */
const position = { depth: 0, forward: false }

/** Open overlays, the top one last. */
let stack: Overlay[] = []

/** A history move on its way; a silent one drops entries of closed overlays and the views never see it. */
let travel: 'silent' | 'loud' | null = null

// A reload keeps the entry, so the page starts at its depth.
if (typeof history !== 'undefined') position.depth = (history.state as Entry | null)?.depth ?? 0

// Registered before any view's listener, so views read the direction of the move that just happened
// and never see an overlay's entry.
if (typeof window !== 'undefined') window.addEventListener('popstate', onpop)

function onpop(e: Event) {
  const entry = history.state as Entry | null
  const depth = entry?.depth ?? 0
  position.forward = depth > position.depth
  position.depth = depth
  const silent = travel === 'silent'
  travel = null

  const left = stack.filter((o) => o.depth !== null && o.depth > depth).reverse()
  stack = stack.filter((o) => !left.includes(o))
  for (const o of left) {
    const canStay = left.length === 1 && depth === o.depth! - 1
    if (o.onback(canStay) === false && canStay) {
      stack.push(o)
      push(o)
      e.stopImmediatePropagation()
      return
    }
  }

  if (entry?.overlay && !isOpen(entry.overlay)) {
    e.stopImmediatePropagation()
    if (silent) back('silent')
    else skipStale()
    return
  }
  if (silent || entry?.overlay) e.stopImmediatePropagation()
  // Overlays opened during the move push after the views' listeners, which may replace the entry landed on.
  if (stack.some((o) => o.depth === null)) setTimeout(sync)
}

function isOpen(id: string): boolean {
  return stack.some((o) => o.id === id)
}

function back(kind: 'silent' | 'loud') {
  travel = kind
  history.back()
}

function push(o: Overlay) {
  const state = history.state as Entry | null
  o.depth = (state?.depth ?? 0) + 1
  pushEntry({ ...state, depth: o.depth, overlay: o.id })
}

/** Drops the entry shown when its overlay closed, then pushes the entries of overlays opened meanwhile. */
function sync() {
  if (travel) return
  const id = (history.state as Entry | null)?.overlay
  if (id && !isOpen(id)) return back('silent')
  for (const o of stack) if (o.depth === null) push(o)
}

/**
 * Opens an overlay over the current entry: it gets an entry of its own, so Back calls `onback`
 * instead of leaving the view underneath. Returns the function that closes it any other way:
 * that drops its entry without the views seeing a move, and does nothing once Back closed it.
 */
export function openOverlay(onback: OnBack): () => void {
  const o: Overlay = { id: crypto.randomUUID(), depth: null, onback }
  stack.push(o)
  if (!travel) push(o)
  return () => {
    if (!stack.includes(o)) return
    stack = stack.filter((x) => x !== o)
    // After the current update, so an overlay it opens in its place pushes without waiting for a move.
    queueMicrotask(sync)
  }
}

/** Moves `delta` entries through history; overlays opened or closed meanwhile wait for the move to land. */
export function go(delta: number): void {
  travel = 'loud'
  history.go(delta)
}

/** Goes back to the entry under the view the open overlays cover, closing them on the way. */
export function leaveView(): void {
  const bottom = stack.find((o) => o.depth !== null)?.depth ?? position.depth + 1
  go(bottom - 2 - position.depth)
}

/** The entry a page load starts on: the entry's depth and mark, without the views it pointed at. */
export function startEntry(state: unknown): Entry {
  const entry = state as Entry | null
  return { depth: entry?.depth ?? 0, next: entry?.next }
}

/** Pushes `entry`, which drops every entry ahead of the current one. */
export function pushEntry<T extends Entry>(entry: T): void {
  history.replaceState({ ...history.state, next: true }, '')
  history.pushState({ ...entry, next: false }, '')
  position.depth = entry.depth
}

/**
 * Which way to leave an entry whose overlay is gone: on in the direction of travel,
 * or back when travelling back or when no entry lies ahead.
 */
export function staleStep(forward: boolean, ahead: boolean): 'forward' | 'back' {
  return forward && ahead ? 'forward' : 'back'
}

/** Leaves the current entry, whose overlay is gone. */
export function skipStale(): void {
  const ahead = (history.state as Entry | null)?.next === true
  travel = 'loud'
  if (staleStep(position.forward, ahead) === 'forward') history.forward()
  else history.back()
}
