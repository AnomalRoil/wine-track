import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import App from './App.svelte'
import * as db from './lib/db'
import { check } from './lib/check.svelte'
import { settings } from './lib/settings.svelte'
import { makeWine } from './lib/testing'
import type { Wine } from './lib/types'

vi.mock('./lib/db')
vi.mock('./lib/lwinData.svelte', () => ({ initLwin: vi.fn(async () => {}), searchLwin: vi.fn(async () => []), matchLwin: vi.fn(), findLwin: vi.fn(), lwinDesignations: vi.fn(async () => []) }))

const data = (wines: Wine[] = []): db.Data => ({ wines, tastings: [], cellars: [{ id: 'home', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] })

beforeEach(() => {
  settings.locale = 'en'
  vi.mocked(db.loadAll).mockResolvedValue(data())
})

it('closes the capture opened from Add bottle on Back and stays on the list', async () => {
  render(App)
  const depth = history.state?.depth ?? 0
  await fireEvent.click(await screen.findByRole('button', { name: 'Add bottle' }))
  expect(await screen.findByRole('button', { name: 'Enter manually' })).toBeTruthy()
  await vi.waitFor(() => expect(history.state?.depth).toBe(depth + 1))

  history.back()
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Enter manually' })).toBeNull())
  expect(screen.getByText('No wines yet. Add your first bottle!')).toBeTruthy()
  expect(history.state?.depth ?? 0).toBe(depth)
})

it('leaves a wine with its Add form open in one tap on the header Back arrow', async () => {
  vi.mocked(db.loadAll).mockResolvedValue(data([makeWine({ name: 'Clos' })]))
  render(App)
  const depth = history.state?.depth ?? 0
  await fireEvent.click(await screen.findByText(/Clos/))
  await fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
  await vi.waitFor(() => expect(history.state?.depth).toBe(depth + 2))

  await fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  await vi.waitFor(() => expect(history.state?.depth ?? 0).toBe(depth))
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
})

it('opens the check screen from the finished notice while a wine is open', async () => {
  vi.mocked(db.loadAll).mockResolvedValue(data([makeWine({ name: 'Clos' })]))
  render(App)
  await fireEvent.click(await screen.findByText(/Clos/))
  await screen.findByRole('button', { name: 'Back' })
  // Browsers start a history move after the current task, from the entry shown then.
  const go = history.go.bind(history)
  const later = vi.spyOn(history, 'go').mockImplementation((delta) => void setTimeout(() => go(delta)))
  check.finished = true
  await fireEvent.click(await screen.findByRole('button', { name: 'View' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Check my collection' })).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.getByRole('heading', { level: 1, name: 'Check my collection' })).toBeTruthy()
  expect(history.state?.screen).toBe('check')
  later.mockRestore()
})
