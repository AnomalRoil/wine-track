import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

async function loadModule(raw: string | null) {
  if (raw !== null) localStorage.setItem('wine-track:settings', raw)
  vi.resetModules()
  return import('./settings.svelte')
}

async function loadWith(model: unknown) {
  return (await loadModule(JSON.stringify({ model }))).settings.model
}

it.each([
  ['claude-opus-5', 'claude-opus-5-5'],
  ['claude-sonnet-4-6', 'claude-sonnet-5-5'],
  ['claude-haiku-4-5', 'claude-haiku-5-5'],
  ['claude-haiku-5-5', 'claude-haiku-5-5'],
  ['claude-unknown', 'claude-sonnet-5-5'],
  [42, 'claude-sonnet-5-5'],
])('a stored model %j loads as %j', async (stored, want) => {
  expect(await loadWith(stored)).toBe(want)
})

it('validates primitive fields when localStorage has corrupted types so hasApiKey never crashes', async () => {
  const { settings, hasApiKey } = await loadModule(
    JSON.stringify({
      apiKey: 12345,
      workspaceId: { nested: true },
      hidePrices: 'yes',
      lastBackupAt: 'not-a-number',
      locale: 'xx',
      currency: 'BTC',
      tempUnit: 'K',
    }),
  )
  expect(settings.apiKey).toBe('')
  expect(settings.workspaceId).toBe('')
  expect(settings.hidePrices).toBe(false)
  expect(settings.lastBackupAt).toBeNull()
  expect(settings.currency).toBe('EUR')
  expect(settings.tempUnit).toBe('C')
  expect(() => hasApiKey()).not.toThrow()
  expect(hasApiKey()).toBe(false)
})

it('falls back to defaults when localStorage holds a non-object JSON value', async () => {
  for (const raw of ['null', '"hello"', '[]', '42', '{broken']) {
    const { settings, hasApiKey } = await loadModule(raw)
    expect(settings.apiKey).toBe('')
    expect(settings.hidePrices).toBe(false)
    expect(settings.lastBackupAt).toBeNull()
    expect(hasApiKey()).toBe(false)
  }
})

it('preserves valid legacy settings fields', async () => {
  const { settings, hasApiKey } = await loadModule(
    JSON.stringify({
      apiKey: 'sk-ant-test',
      workspaceId: 'ws-1',
      model: 'claude-sonnet-4-6',
      locale: 'fr',
      currency: 'CHF',
      tempUnit: 'F',
      hidePrices: true,
      lastBackupAt: 1700000000000,
    }),
  )
  expect(settings).toEqual({
    apiKey: 'sk-ant-test',
    workspaceId: 'ws-1',
    model: 'claude-sonnet-5-5',
    locale: 'fr',
    currency: 'CHF',
    tempUnit: 'F',
    hidePrices: true,
    lastBackupAt: 1700000000000,
  })
  expect(hasApiKey()).toBe(true)
})

it('does not throw when localStorage.setItem fails', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('QuotaExceededError')
  })
  const { settings } = await loadModule(null)
  expect(() => {
    settings.hidePrices = true
  }).not.toThrow()
  expect(settings.hidePrices).toBe(true)
})
