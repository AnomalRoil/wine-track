import { describe, expect, it } from 'vitest'
import { MAX_YEAR } from './aging'
import { parseCsv } from './csv'
import { byLabel, exportCsv, templateCsv } from './csvExport'
import { parseImport, planImport } from './csvImport'
import { makeMovement as mv, makeWine } from './testing'

const HEADER = ['cellar', 'name', 'producer', 'vintage', 'quantity', 'size (cl)', 'color', 'region', 'appellation', 'site', 'appellation type', 'country', 'grapes', 'purchase price', 'purchase place', 'notes', 'tags', 'drink from', 'peak from', 'peak until', 'drink until', 'lwin']
const cellsOf = (text: string) => parseCsv(text).map((r) => r.cells)

const cellars = [
  { id: 'b', name: 'Garage', position: 1, storage: {} },
  { id: 'main', name: '', position: 0, storage: {} },
]
const name = (id: string) => cellars.find((c) => c.id === id)!.name || 'My cellar'
const wines = [
  makeWine({ id: 'w1', name: 'Clos', producer: 'Zed', region: 'Rhône', appellation: 'Cornas', site: 'Les Ruchets', designation: 'AOP', country: 'France', grapes: ['Syrah', 'Grenache'], grapeShares: { Syrah: 70, Grenache: 30 }, tags: ['party'], sizeCl: 150, drinkFrom: 2024, peakUntil: 2032, lwin: '1066553' }),
  makeWine({ id: 'w2', name: '=Formula', producer: 'Abel', vintage: null, color: 'white' }),
  makeWine({ id: 'w3', name: 'Gone', producer: 'Abel', sizeCl: 1500 }),
]
const movements = [
  mv({ id: '1', wineId: 'w1', quantity: 4, cellarId: 'main', unitPrice: 10, place: 'Lavinia', note: 'fair' }),
  mv({ id: '2', wineId: 'w1', quantity: 2, cellarId: 'b', unitPrice: 15, place: 'Domaine' }),
  mv({ id: '3', wineId: 'w2', quantity: 1, cellarId: 'b' }),
  mv({ id: '4', wineId: 'w3', quantity: 1, cellarId: 'b' }),
  mv({ id: '5', wineId: 'w3', kind: 'consume', quantity: 1, cellarId: 'b' }),
]

describe('exportCsv', () => {
  const csv = exportCsv(wines, movements, cellars, name)

  it('writes one row per wine and cellar, then wines out of stock', () => {
    expect(cellsOf(csv)).toEqual([
      HEADER,
      ['My cellar', 'Clos', 'Zed', '2020', '4', '150', 'red', 'Rhône', 'Cornas', 'Les Ruchets', 'AOP', 'France', 'Syrah 70%, Grenache 30%', '11.67', 'Lavinia', 'fair', 'party', '2024', '', '2032', '', '1066553'],
      ['Garage', "'=Formula", 'Abel', '', '1', '75', 'white', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['Garage', 'Clos', 'Zed', '2020', '2', '150', 'red', 'Rhône', 'Cornas', 'Les Ruchets', 'AOP', 'France', 'Syrah 70%, Grenache 30%', '11.67', 'Domaine', '', 'party', '2024', '', '2032', '', '1066553'],
      ['', 'Gone', 'Abel', '2020', '0', '1500', 'red', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ])
  })

  it('writes a single grape as the whole wine', () => {
    const single = exportCsv([makeWine({ grapes: ['Chardonnay'] })], [], cellars, name)
    expect(cellsOf(single)[1][12]).toBe('Chardonnay 100%')
  })

  it('reimports onto the same wines', () => {
    const parsed = parseImport(csv, 2026)
    if (!parsed.ok) throw new Error(parsed.error)
    const plan = planImport(parsed.rows, wines, { cellars, defaultCellarName: 'My cellar', date: '', now: 0, newId: () => 'new' })
    expect(plan.matches.map((m) => m.kind)).toEqual(['existing', 'existing', 'existing', 'existing'])
    expect(parsed.rows[1].draft.name).toBe('=Formula')
    expect(parsed.rows[0].draft).toMatchObject({ region: 'Rhône', appellation: 'Cornas', site: 'Les Ruchets', designation: 'AOP', country: 'France' })
    expect(parsed.rows.map((r) => r.draft.lwin)).toEqual(['1066553', null, '1066553', null])
    expect(plan.cellars).toEqual([])
    expect(plan.movements.map((m) => m.place)).toEqual(['Lavinia', '', 'Domaine'])
    expect(parsed.rows[0].draft.grapeShares).toEqual({ Syrah: 70, Grenache: 30 })
    expect(parsed.rows[0].window).toEqual({ drinkFrom: 2024, peakFrom: null, peakUntil: 2032, drinkUntil: null })
  })
})

it('reimports names that start with a formula sign or an apostrophe unchanged', () => {
  const names = [makeWine({ id: 'f', name: '=Clos' }), makeWine({ id: 'q', name: "'=Clos" }), makeWine({ id: 'a', name: "'Twas" })]
  const parsed = parseImport(exportCsv(names, [], cellars, name), 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  const plan = planImport(parsed.rows, names, { cellars, defaultCellarName: 'My cellar', date: '', now: 0, newId: () => 'new' })
  const matched = parsed.rows.map((r, i) => [r.draft.name, plan.matches[i]])
  expect(matched).toEqual(
    expect.arrayContaining([
      ['=Clos', { kind: 'existing', wineId: 'f' }],
      ["'=Clos", { kind: 'existing', wineId: 'q' }],
      ["'Twas", { kind: 'existing', wineId: 'a' }],
    ]),
  )
})

it('reimports nonstandard sizes in centiliters', () => {
  const odd = [makeWine({ id: 'w', name: 'Big', sizeCl: 500 }), makeWine({ id: 'm', name: 'Mini', sizeCl: 5 })]
  const parsed = parseImport(exportCsv(odd, [], cellars, name), 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  expect(parsed.rows.map((r) => r.draft.sizeCl)).toEqual([500, 5])
})

it('reimports drinking windows up to the last year the editor accepts', () => {
  const late = [makeWine({ id: 'l', drinkFrom: 2150, drinkUntil: MAX_YEAR })]
  const parsed = parseImport(exportCsv(late, [], cellars, name), 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  expect(parsed.rows.map((r) => [r.window, r.errors])).toEqual([[{ drinkFrom: 2150, peakFrom: null, peakUntil: null, drinkUntil: MAX_YEAR }, []]])
})

it('reimports drinking windows whose years are out of order', () => {
  const unordered = [makeWine({ id: 'u', drinkFrom: 2030, drinkUntil: 2025 })]
  const parsed = parseImport(exportCsv(unordered, [], cellars, name), 2026)
  if (!parsed.ok) throw new Error(parsed.error)
  expect(parsed.rows.map((r) => [r.window, r.errors])).toEqual([[{ drinkFrom: 2030, peakFrom: null, peakUntil: null, drinkUntil: 2025 }, []]])
})

describe('templateCsv', () => {
  it('holds the header only', () => {
    expect(cellsOf(templateCsv())).toEqual([HEADER])
  })
})

describe('byLabel', () => {
  it('orders wines by producer, name and vintage', () => {
    const list = [
      makeWine({ id: '1', producer: 'Zed', name: 'A', vintage: 2020 }),
      makeWine({ id: '2', producer: 'Abel', name: 'B', vintage: 2019 }),
      makeWine({ id: '3', producer: 'Abel', name: 'A', vintage: 2021 }),
      makeWine({ id: '4', producer: 'Abel', name: 'A', vintage: null }),
    ]
    expect([...list].sort(byLabel).map((w) => w.id)).toEqual(['4', '3', '2', '1'])
  })
})
