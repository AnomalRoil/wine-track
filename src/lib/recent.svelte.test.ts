import { beforeEach, expect, it, vi } from 'vitest'

const KEY = 'wine-track:recent'

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
  vi.restoreAllMocks()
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

async function reimport() {
  vi.resetModules()
  return import('./recent.svelte')
}
