import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { parseImport } from '../lib/csvImport'
import * as db from '../lib/db'
import type { LwinWine } from '../lib/lwin'
import { initLwin, searchLwin } from '../lib/lwinData.svelte'
import { settings } from '../lib/settings.svelte'
import { applyImport, store } from '../lib/store.svelte'
import { makeWine } from '../lib/testing'
import CaptureFlow from './CaptureFlow.svelte'

vi.mock('../lib/db')
vi.mock('../lib/lwinData.svelte', () => ({ initLwin: vi.fn(), searchLwin: vi.fn(), matchLwin: vi.fn() }))

const lesClos: LwinWine = {
  lwin: '1066540',
  producer: 'Vincent Dauvissat',
  label: 'Chablis Grand Cru, Les Clos',
  country: 'France',
  region: 'Burgundy',
  subRegion: 'Chablis',
  colour: 'White',
  subType: 'Still',
  firstVintage: null,
  finalVintage: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  settings.locale = 'en'
  vi.mocked(initLwin).mockResolvedValue()
  vi.mocked(searchLwin).mockResolvedValue([{ wine: lesClos, score: 1 }])
  const wine = makeWine({ name: lesClos.label, producer: lesClos.producer, vintage: null, color: 'white', lwin: null })
  Object.assign(store, { wines: [wine], tastings: [], cellars: [{ id: 'home', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [], restoring: false })
})

const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: label })

it('drops a duplicate an import coded meanwhile and keeps the draft for a retry', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved, intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Producer'), { target: { value: 'Dauvissat' } })
  await fireEvent.click(await screen.findByRole('button', { name: /Les Clos/ }))
  await fireEvent.click(button('Save'))
  expect(button('Add the bottles to it')).toBeTruthy()

  let imported!: () => void
  vi.mocked(db.putImport).mockImplementation(() => new Promise<void>((resolve) => (imported = resolve)))
  const parsed = parseImport(`name,producer,vintage,lwin\n"${lesClos.label}",${lesClos.producer},,1066553\n`, 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  const done = applyImport(parsed.rows, { defaultCellarName: 'Home', date: '2026-01-01', now: 0, newId: () => crypto.randomUUID() })
  await vi.waitFor(() => expect(db.putImport).toHaveBeenCalled())
  await fireEvent.click(button('Add the bottles to it'))
  imported()
  await done

  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Add the bottles to it' })).toBeNull()
  expect(screen.getByText('LWIN 1066540')).toBeTruthy()
  expect(store.wines.map((w) => w.lwin)).toEqual(['1066553'])

  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(store.wines.map((w) => w.lwin)).toEqual(['1066553', '1066540'])
  expect(store.movements.filter((m) => m.wineId === store.wines[1].id)).toHaveLength(1)
})

it('records where the captured bottles were bought', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved, intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: 'Other' } })
  await fireEvent.input(screen.getByLabelText('Bought at'), { target: { value: 'Cave Bérard ' } })
  await fireEvent.click(button('Save'))

  await vi.waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(store.movements).toEqual([expect.objectContaining({ kind: 'add', quantity: 1, place: 'Cave Bérard' })])
})

it('adds the bottle count chosen when capturing into a cellar', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved, intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: 'Other' } })
  await fireEvent.input(screen.getByLabelText('Bottles'), { target: { value: '3' } })
  await fireEvent.click(button('Save'))

  await vi.waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(store.movements).toEqual([expect.objectContaining({ kind: 'add', quantity: 3, cellarId: 'home' })])
})

it('adds the bottle count chosen to a duplicate when capturing into a cellar', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved, intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: lesClos.label } })
  await fireEvent.input(screen.getByLabelText('Producer'), { target: { value: lesClos.producer } })
  await fireEvent.input(screen.getByLabelText('Bottles'), { target: { value: '3' } })
  await fireEvent.click(button('Save'))
  await fireEvent.click(button('Add the bottles to it'))

  await vi.waitFor(() => expect(onsaved).toHaveBeenCalled())
  expect(store.wines).toHaveLength(1)
  expect(store.movements).toEqual([expect.objectContaining({ kind: 'add', quantity: 3, wineId: store.wines[0].id })])
})

it('refuses fewer than one bottle when capturing into a cellar', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved, intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: 'Other' } })
  await fireEvent.input(screen.getByLabelText('Bottles'), { target: { value: '0' } })
  expect((screen.getByLabelText('Bottles') as HTMLInputElement).validity.valid).toBe(false)
  await fireEvent.click(button('Save'))
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(onsaved).not.toHaveBeenCalled()
  expect(store.movements).toEqual([])
})

it('keeps offering to add the bottles to a duplicate when capturing into a cellar', async () => {
  render(CaptureFlow, { onsaved: vi.fn(), intoCellar: 'home' })
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: lesClos.label } })
  await fireEvent.input(screen.getByLabelText('Producer'), { target: { value: lesClos.producer } })
  await fireEvent.click(button('Save'))
  await fireEvent.input(screen.getByLabelText('Bottles'), { target: { value: '' } })

  expect(button('Add the bottles to it')).toBeTruthy()
})

it('blocks invalid prices, steps quantity by 1, sets aria-pressed on color chips, and locks during restore', async () => {
  const onsaved = vi.fn()
  render(CaptureFlow, { onsaved })
  await fireEvent.click(button('Enter manually'))
  expect(screen.getByLabelText<HTMLInputElement>('Bottles').step).toBe('1')
  expect(button('Red').getAttribute('aria-pressed')).toBe('true')
  expect(button('White').getAttribute('aria-pressed')).toBe('false')

  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: 'Other' } })
  const price = screen.getByLabelText<HTMLInputElement>('Price per bottle')
  await fireEvent.input(price, { target: { value: '10/0' } })
  expect(price.validity.valid).toBe(false)
  await fireEvent.click(button('Save'))
  expect(onsaved).not.toHaveBeenCalled()

  store.restoring = true
  await vi.waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Wine name').matches(':disabled')).toBe(true))
})
