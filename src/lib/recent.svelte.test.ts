import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const KEY = 'wine-track:recent'

// Each import adds a storage listener; drop them so earlier tests' modules stay out of later ones.
const listeners: EventListenerOrEventListenerObject[] = []
const addEventListener = window.addEventListener.bind(window)

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
  vi.restoreAllMocks()
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) => {
    if (type === 'storage') listeners.push(listener)
    addEventListener(type, listener)
  })
})

afterEach(() => {
  for (const l of listeners.splice(0)) window.removeEventListener('storage', l)
})

it('loads the stored touches and saves new ones', async () => {
  localStorage.setItem(KEY, JSON.stringify({ a: 1 }))
  const { recent, touchWines } = await import('./recent.svelte')
  expect(recent.touches).toEqual({ a: 1 })
  vi.spyOn(Date, 'now').mockReturnValue(5)
  touchWines('b', 'c')
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ a: 1, b: 5, c: 5 })
  const reloaded = await reimport()
  expect(reloaded.recent.touches).toEqual({ a: 1, b: 5, c: 5 })
})

it('starts empty on a corrupt value', async () => {
  localStorage.setItem(KEY, '{oops')
  const { recent } = await import('./recent.svelte')
  expect(recent.touches).toEqual({})
})

it('starts empty and keeps touches in memory when storage fails', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  const { recent, touchWines } = await import('./recent.svelte')
  expect(recent.touches).toEqual({})
  vi.spyOn(Date, 'now').mockReturnValue(5)
  touchWines('a')
  expect(recent.touches).toEqual({ a: 5 })
})

it('keeps the touches another tab saved', async () => {
  const { recent, touchWines } = await import('./recent.svelte')
  localStorage.setItem(KEY, JSON.stringify({ other: 3 }))
  vi.spyOn(Date, 'now').mockReturnValue(5)
  touchWines('a')
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ other: 3, a: 5 })
  expect(recent.touches).toEqual({ other: 3, a: 5 })
})

it('follows touches from another tab', async () => {
  const { recent } = await import('./recent.svelte')
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: JSON.stringify({ other: 3 }) }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated', newValue: JSON.stringify({ x: 1 }) }))
  expect(recent.touches).toEqual({ other: 3 })
})

it('saves back a touch another tab overwrote', async () => {
  const { touchWines } = await import('./recent.svelte')
  vi.spyOn(Date, 'now').mockReturnValue(5)
  touchWines('a')
  // The other tab read the store before 'a' was saved.
  localStorage.setItem(KEY, JSON.stringify({ b: 6 }))
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: JSON.stringify({ b: 6 }) }))
  const reloaded = await reimport()
  expect(reloaded.recent.touches).toEqual({ a: 5, b: 6 })
})

it('does not write back a value that adds nothing', async () => {
  const { recent } = await import('./recent.svelte')
  recent.touches = { a: 1 }
  const setItem = vi.spyOn(Storage.prototype, 'setItem')
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: JSON.stringify({ b: 2, a: 1 }) }))
  expect(setItem).not.toHaveBeenCalled()
  expect(recent.touches).toEqual({ a: 1, b: 2 })
})

it('settles when two tabs tie at the limit', async () => {
  const { MAX_TOUCHES } = await import('./recent')
  const tied = (prefix: string) => Object.fromEntries(Array.from({ length: MAX_TOUCHES }, (_, i) => [`${prefix}${i}`, 1]))
  const { recent } = await import('./recent.svelte')
  recent.touches = tied('b')
  const setItem = vi.spyOn(Storage.prototype, 'setItem')
  // The other tab already merged ours into its own and saved the result.
  const theirs = JSON.stringify(Object.fromEntries(Object.entries({ ...tied('a'), ...tied('b') }).sort().slice(0, MAX_TOUCHES)))
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: theirs }))
  expect(setItem).not.toHaveBeenCalled()
})

async function reimport() {
  vi.resetModules()
  return import('./recent.svelte')
}
