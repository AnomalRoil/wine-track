import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { check } from '../lib/check.svelte'
import { newCheck, startRun } from '../lib/checkRun'
import * as db from '../lib/db'
import { wineLabel } from '../lib/labels'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import { makeWine } from '../lib/testing'
import CheckCollection from './CheckCollection.svelte'
import CheckStart from './CheckStart.svelte'
import More from './More.svelte'
import TabBar from './TabBar.svelte'

vi.mock('../lib/db')
vi.mock('../lib/lwinData.svelte', () => ({ findLwin: vi.fn(async (codes: string[]) => codes.map(() => null)) }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.putCheck).mockResolvedValue()
  settings.locale = 'en'
  settings.model = 'claude-sonnet-5-5'
  settings.apiKey = 'sk-test'
  store.loaded = true
  store.wines = []
  check.state = null
  check.finished = false
  check.elsewhere = false
})

it('shows the wines each scope covers and the estimate of the one chosen', async () => {
  const estimate = vi.fn((scope: string) => (scope === 'all' ? { low: 1, high: 4.5 } : { low: 0.1234, high: 1.5 }))
  const onstart = vi.fn()
  render(CheckStart, { counts: { flagged: 2, unchecked: 0, all: 5 }, estimate, onstart, oncancel: () => {} })
  expect(screen.getByText('Estimated cost: $0.12 to $1.50 with claude-sonnet-5-5.')).toBeTruthy()
  expect((screen.getByLabelText('Wines not checked, or changed since (0)') as HTMLInputElement).disabled).toBe(true)
  await fireEvent.click(screen.getByLabelText('All wines (5)'))
  expect(screen.getByText('Estimated cost: $1.00 to $4.50 with claude-sonnet-5-5.')).toBeTruthy()
  await fireEvent.click(screen.getByRole('button', { name: 'Start' }))
  expect(onstart).toHaveBeenCalledWith('all')
})

it('shows the progress of a running check on the More tab and its entry', () => {
  store.wines = [makeWine({ id: 'a' }), makeWine({ id: 'b', name: 'B' })]
  const running = startRun(newCheck(1), ['a', 'b'], 'all', 'claude-sonnet-5-5', 2)
  check.state = { ...running, run: { ...running.run!, queue: ['b'], done: ['a'] } }
  render(More, { onselect: () => {} })
  expect(screen.getByRole('button', { name: /Check my collection\s*1 of 2 checked/ })).toBeTruthy()
  render(TabBar, { tab: 'wines', badges: { more: '1 of 2 checked' }, onselect: () => {} })
  expect(screen.getByRole('button', { name: /More\s*1 of 2 checked/ })).toBeTruthy()
})

it('runs the local checks and applies only the changes accepted in the review', async () => {
  const wine = makeWine({ id: 'w', name: 'Guigal La Landonne', producer: 'Guigal', appellation: 'Côtes du Rhône Villages Plan de Dieu', region: 'Rhône' })
  store.wines = [wine]
  render(CheckCollection, { onopen: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Check my collection' }))
  expect(await screen.findByText('1 wine to look at, out of 1.')).toBeTruthy()
  expect(db.putCheck).toHaveBeenCalled()

  await fireEvent.click(screen.getByRole('button', { name: 'Review changes (3)' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Accept Wine name' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Reject Site' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

  await vi.waitFor(() => expect(db.putWine).toHaveBeenCalledTimes(1))
  const saved = vi.mocked(db.putWine).mock.calls[0][0]
  expect(saved).toMatchObject({ name: 'La Landonne', appellation: 'Côtes du Rhône Villages Plan de Dieu', site: '' })
  // The rejected appellation and site stay dismissed for the wine as saved.
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: /Review changes/ })).toBeNull())
  expect(screen.getByText('No problem found.')).toBeTruthy()
})

it('asks before discarding Claude’s answers', async () => {
  store.wines = [makeWine({ id: 'a' })]
  const answered = { ...newCheck(1), checked: { a: { hash: 'h', checkedAt: 1, answer: {} as never } } }
  check.state = answered
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  render(CheckCollection, { onopen: () => {} })
  await fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  await fireEvent.click(screen.getByRole('button', { name: 'Clear results' }))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(check.state).toEqual(answered)
  expect(db.deleteCheck).not.toHaveBeenCalled()

  confirm.mockReturnValue(true)
  await fireEvent.click(screen.getByRole('button', { name: 'Clear results' }))
  expect(check.state).toBeNull()
  vi.unstubAllGlobals()
})

it('lists the wines Claude could not check, with why', () => {
  const wine = makeWine({ id: 'b', name: 'B' })
  store.wines = [wine]
  const run = startRun(newCheck(1), ['b'], 'all', 'claude-sonnet-5-5', 2)
  check.state = { ...run, run: { ...run.run!, status: 'done', queue: [], failed: [{ wineId: 'b', reason: 'error' }] } }
  render(CheckCollection, { onopen: () => {} })
  expect(screen.getByText('1 wine could not be checked.')).toBeTruthy()
  expect(screen.getByText(`${wineLabel(wine)}: The request to Claude failed.`)).toBeTruthy()
})

it('says why the check stopped in words that fit a check', () => {
  store.wines = [makeWine({ id: 'b', name: 'B' })]
  const run = startRun(newCheck(1), ['b'], 'all', 'claude-sonnet-5-5', 2)
  check.state = { ...run, run: { ...run.run!, status: 'stopped', stopReason: 'offline' } }
  render(CheckCollection, { onopen: () => {} })
  expect(screen.getByRole('alert').textContent?.trim()).toBe('The check stopped. The connection was lost.')
})

it('shows a check another window runs without the controls that change it', () => {
  const wine = makeWine({ id: 'b', name: 'B', vintage: null })
  store.wines = [wine]
  check.state = startRun(newCheck(1), ['b'], 'all', 'claude-sonnet-5-5', 2)
  check.elsewhere = true
  render(CheckCollection, { onopen: () => {} })
  expect(screen.getByText('Check running in another window')).toBeTruthy()
  expect(screen.getByText('0 of 1 checked')).toBeTruthy()
  for (const name of ['Pause', 'Cancel check', 'Clear results', 'Dismiss']) expect(screen.queryByRole('button', { name })).toBeNull()
})
