import { expect, it, vi } from 'vitest'
import { check, initCheck } from './check.svelte'
import * as db from './db'
import { store } from './store.svelte'

vi.mock('./db')

it('takes a free check lock at startup without reading the collection again', async () => {
  const request = vi.fn(async (...args: [string, LockOptions, (lock: Lock | null) => unknown]) => args[2]({} as Lock))
  vi.stubGlobal('navigator', { ...navigator, locks: { request } })
  store.loaded = true
  vi.mocked(db.getCheck).mockResolvedValue(undefined)
  await initCheck()
  expect(check.elsewhere).toBe(false)
  await vi.waitFor(() => expect(request).toHaveBeenCalled())
  expect(db.loadAll).not.toHaveBeenCalled()
  expect(check.elsewhere).toBe(false)
})
