import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { staleStep, type Entry } from './navigation'

describe('staleStep', () => {
  const cases = [
    { name: 'forward with an entry ahead', forward: true, ahead: true, want: 'forward' },
    { name: 'forward onto the last entry', forward: true, ahead: false, want: 'back' },
    { name: 'back', forward: false, ahead: true, want: 'back' },
    { name: 'back onto the last entry', forward: false, ahead: false, want: 'back' },
  ] as const
  for (const c of cases) {
    it(c.name, () => {
      expect(staleStep(c.forward, c.ahead)).toBe(c.want)
    })
  }
})

/** A browser history whose entries, unlike the page's module state, survive a reload. */
function fakeHistory(async = false) {
  const entries: unknown[] = [null]
  let index = 0
  const window = new EventTarget()
  const move = (n: number) => {
    index += n
    window.dispatchEvent(new Event('popstate'))
  }
  // Browsers traverse history asynchronously; `async` makes each move land on a later task.
  const go = (n: number) => (async ? setTimeout(() => move(n)) : move(n))
  const history = {
    get state() {
      return entries[index]
    },
    replaceState: (state: unknown) => (entries[index] = structuredClone(state)),
    pushState: (state: unknown) => entries.splice(++index, entries.length, structuredClone(state)),
    back: () => go(-1),
    forward: () => go(1),
    go,
  }
  return { window, history, index: () => index }
}

describe('stale overlay entries', () => {
  // The module imported above listens to the real window.
  beforeEach(() => vi.resetModules())
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('goes on past a stale overlay entry after a reload', async () => {
    const fake = fakeHistory()
    vi.stubGlobal('window', fake.window)
    vi.stubGlobal('history', fake.history)

    let nav = await import('./navigation')
    fake.history.replaceState({ depth: 0 })
    nav.pushEntry({ depth: 1, overlay: 'gone' })
    nav.pushEntry({ depth: 2, wine: 'w1' })
    fake.history.back()
    expect(fake.index()).toBe(0)

    vi.resetModules()
    nav = await import('./navigation')
    fake.history.replaceState({ depth: 0 })
    fake.history.forward()
    expect(fake.index()).toBe(2)
  })

  it('goes back past a stale overlay entry after a reload at depth 2', async () => {
    const fake = fakeHistory()
    vi.stubGlobal('window', fake.window)
    vi.stubGlobal('history', fake.history)

    let nav = await import('./navigation')
    fake.history.replaceState({ depth: 0 })
    nav.pushEntry({ depth: 1, overlay: 'gone' })
    nav.pushEntry({ depth: 2, wine: 'w1' })

    vi.resetModules()
    nav = await import('./navigation')
    fake.history.replaceState({ ...(fake.history.state as object), wine: null })
    fake.history.back()
    expect(fake.index()).toBe(0)
  })

  it('unwinds to the root after a reload with an overlay open', async () => {
    const fake = fakeHistory(true)
    vi.stubGlobal('window', fake.window)
    vi.stubGlobal('history', fake.history)

    let nav = await import('./navigation')
    fake.history.replaceState({ depth: 0 })
    nav.pushEntry({ depth: 1, overlay: 'gone' })

    vi.resetModules()
    nav = await import('./navigation')
    fake.history.replaceState({ ...nav.startEntry(fake.history.state), tab: 'wines' })
    // Selecting a tab unwinds to the root, while the view it mounts checks its entry right away.
    fake.history.go(-1)
    if ((fake.history.state as Entry).overlay) nav.skipStale()
    await vi.waitFor(() => expect(fake.index()).toBe(0))
    await new Promise((resolve) => setTimeout(resolve))
    expect(fake.index()).toBe(0)
  })
})

describe('openOverlay', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  /** The navigation module over an async fake history, and the entries a view listener saw. */
  async function setup() {
    const fake = fakeHistory(true)
    vi.stubGlobal('window', fake.window)
    vi.stubGlobal('history', fake.history)
    const nav = await import('./navigation')
    const seen: Entry[] = []
    fake.window.addEventListener('popstate', () => seen.push(fake.history.state as Entry))
    fake.history.replaceState({ depth: 0 })
    return { fake, nav, seen }
  }

  /** Lets moves land and the deferred sync run. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

  it('pushes one entry per overlay', async () => {
    const { fake, nav } = await setup()
    nav.openOverlay(() => {})
    expect(fake.index()).toBe(1)
    expect(fake.history.state).toMatchObject({ depth: 1, overlay: expect.any(String) })
  })

  it('closes the top overlay only on Back, unseen by the views', async () => {
    const { fake, nav, seen } = await setup()
    const outer = vi.fn()
    const inner = vi.fn()
    nav.openOverlay(outer)
    nav.openOverlay(inner)
    fake.history.back()
    await settle()
    expect(inner).toHaveBeenCalledWith(true)
    expect(outer).not.toHaveBeenCalled()
    expect(seen).toEqual([])

    fake.history.back()
    await settle()
    expect(outer).toHaveBeenCalledOnce()
    expect(fake.index()).toBe(0)
    expect(seen).toEqual([{ depth: 0, next: true }])
  })

  it('drops the entry of an overlay closed otherwise without the views seeing a move', async () => {
    const { fake, nav, seen } = await setup()
    const onback = vi.fn()
    const close = nav.openOverlay(onback)
    close()
    await settle()
    expect(fake.index()).toBe(0)
    expect(onback).not.toHaveBeenCalled()
    expect(seen).toEqual([])

    // Later Backs still work: the next overlay closes, and nothing else moved.
    const next = vi.fn()
    nav.openOverlay(next)
    expect(fake.index()).toBe(1)
    fake.history.back()
    await settle()
    expect(next).toHaveBeenCalledOnce()
    expect(fake.index()).toBe(0)
  })

  it('unwinds nested overlays closed together', async () => {
    const { fake, nav, seen } = await setup()
    const closeOuter = nav.openOverlay(() => {})
    const closeInner = nav.openOverlay(() => {})
    closeInner()
    closeOuter()
    await vi.waitFor(() => expect(fake.index()).toBe(0))
    await settle()
    expect(fake.index()).toBe(0)
    expect(seen).toEqual([])
  })

  it('ignores a close after Back closed the overlay, e.g. when a pending save ends', async () => {
    const { fake, nav } = await setup()
    nav.pushEntry({ depth: 1, wine: 'w1' })
    let saved: () => void = () => {}
    const save = new Promise<void>((resolve) => (saved = resolve))
    const close = nav.openOverlay(() => {})
    fake.history.back()
    await settle()
    expect(fake.index()).toBe(1)
    void save.then(close)
    saved()
    await settle()
    expect(fake.index()).toBe(1)
  })

  it('stays open when Back is refused, and closes on the next Back', async () => {
    const { fake, nav, seen } = await setup()
    let keep = true
    const onback = vi.fn(() => !keep)
    nav.openOverlay(onback)
    fake.history.back()
    await settle()
    expect(onback).toHaveBeenCalledWith(true)
    expect(fake.index()).toBe(1)
    expect(seen).toEqual([])

    keep = false
    fake.history.back()
    await settle()
    expect(onback).toHaveBeenCalledTimes(2)
    expect(fake.index()).toBe(0)
  })

  it('opens over the entry a move in flight lands on', async () => {
    const { fake, nav } = await setup()
    nav.pushEntry({ depth: 1, wine: 'w1' })
    nav.go(-1)
    nav.openOverlay(() => {})
    await settle()
    expect(fake.index()).toBe(1)
    expect(fake.history.state).toMatchObject({ depth: 1, overlay: expect.any(String) })
  })

  it('skips the entry of a closed overlay left under a view', async () => {
    const { fake, nav, seen } = await setup()
    const close = nav.openOverlay(() => {})
    nav.pushEntry({ depth: 2, wine: 'w1' })
    close()
    await settle()
    expect(fake.index()).toBe(2)

    fake.history.back()
    await vi.waitFor(() => expect(fake.index()).toBe(0))
    await settle()
    expect(seen.some((state) => state.overlay)).toBe(false)

    fake.history.forward()
    await vi.waitFor(() => expect(fake.index()).toBe(2))
    expect(seen.some((state) => state.overlay)).toBe(false)
  })

  it('leaves the view under open overlays in one move', async () => {
    const { fake, nav, seen } = await setup()
    nav.pushEntry({ depth: 1, wine: 'w1' })
    const form = vi.fn()
    nav.openOverlay(form)
    nav.openOverlay(() => {})
    nav.leaveView()
    await settle()
    expect(fake.index()).toBe(0)
    expect(form).toHaveBeenCalledWith(false)
    expect(seen).toEqual([{ depth: 0, next: true }])
  })

  it('leaves the view one entry back when no overlay is open', async () => {
    const { fake, nav } = await setup()
    nav.pushEntry({ depth: 1, wine: 'w1' })
    nav.leaveView()
    await settle()
    expect(fake.index()).toBe(0)
  })
})
