import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as db from '../lib/db'
import { today } from '../lib/due'
import type { DetailsLookup } from '../lib/extract'
import type { LwinWine } from '../lib/lwin'
import { findLwin, matchLwin } from '../lib/lwinData.svelte'
import { settings } from '../lib/settings.svelte'
import { patchWine, restore, store } from '../lib/store.svelte'
import { makeWine, sse } from '../lib/testing'
import WineDetail from './WineDetail.svelte'

vi.mock('../lib/db')
vi.mock('../lib/lwinData.svelte', async (original) => ({ ...(await original<typeof import('../lib/lwinData.svelte')>()), matchLwin: vi.fn(), findLwin: vi.fn() }))

const home = { id: 'home', name: '', position: 0, storage: {} }

const answer: DetailsLookup = {
  grapes: { grapes: [], confidence: 'unknown', sourceUrl: null },
  region: 'Beaujolais',
  appellation: 'Morgon',
  site: null,
  designation: null,
  country: 'France',
  color: 'unknown',
  aging: {
    drinkFrom: 2024,
    peakFrom: null,
    peakUntil: null,
    drinkUntil: 2035,
    servingMinC: 14,
    servingMaxC: 16,
    decantMinutes: null,
    profile: null,
    source: 'merchant',
    sourceUrl: 'https://shop.example/py',
  },
  value: { perBottle: 32.5, currency: 'EUR', confidence: 'listed-price', sourceUrl: 'https://shop.example/py' },
}

/** Answers the next API request when the test calls it. */
let respond: (() => void) | undefined
/** The response the next API request gets. */
let reply: () => Response

const ok = (data: DetailsLookup) => () => sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(data) }] })
const unauthorized = () =>
  new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  })

const morgon: LwinWine = {
  lwin: '1234567',
  producer: 'Jean Foillard',
  label: 'Morgon, Côte du Py',
  country: 'France',
  region: 'Burgundy',
  subRegion: 'Beaujolais',
  colour: 'Red',
  subType: 'Still',
  firstVintage: null,
  finalVintage: null,
  site: '',
  designation: '',
}

beforeEach(() => {
  vi.resetAllMocks()
  respond = undefined
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.getLwin).mockResolvedValue(undefined)
  vi.mocked(matchLwin).mockImplementation(async (drafts) => drafts.map(() => []))
  vi.mocked(findLwin).mockImplementation(async (codes) => codes.map(() => null))
  reply = ok(answer)
  Object.assign(settings, { locale: 'en', apiKey: 'test-key', currency: 'EUR', hidePrices: false })
  Object.assign(store, {
    wines: [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, value: 25, valueHistory: [{ date: '2025-01-01', value: 25 }] })],
    tastings: [],
    cellars: [home],
    movements: [],
    racks: [],
    placements: [],
    restoring: false,
  })
  vi.stubGlobal('fetch', (_url: string) => new Promise<Response>((resolve) => (respond = () => resolve(reply()))))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: label })

async function edit() {
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button('Edit wine'))
}

async function ask() {
  respond = undefined
  await fireEvent.click(button('Look up details online'))
  await vi.waitFor(() => expect(respond).toBeDefined())
}

async function lookUp() {
  await edit()
  await ask()
}

const rejected = 'The API rejected your key. Check it in Settings.'

async function save() {
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
}

async function review() {
  respond!()
  return within(await screen.findByRole('dialog', { name: 'Found online' }))
}

const row = (dialog: ReturnType<typeof within>, field: string) => dialog.getByRole('button', { name: `Accept ${field}` }).closest('li')!
const pressed = (dialog: ReturnType<typeof within>, name: string) => dialog.getByRole('button', { name }).getAttribute('aria-pressed')

it('applies the empty fields it found, and the window and value once accepted', async () => {
  await lookUp()
  const dialog = await review()
  expect(pressed(dialog, 'Accept Region')).toBe('true')
  expect(pressed(dialog, 'Accept Drinking window')).toBe('true')
  expect(pressed(dialog, 'Accept Value per bottle')).toBe('false')
  await fireEvent.click(dialog.getByRole('button', { name: 'Reject Appellation' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Beaujolais')
  expect(screen.getByLabelText<HTMLInputElement>('Appellation').value).toBe('')
  await save()

  expect(store.wines[0]).toMatchObject({
    region: 'Beaujolais',
    appellation: '',
    country: 'France',
    drinkFrom: 2024,
    drinkUntil: 2035,
    windowSource: { kind: 'merchant', url: 'https://shop.example/py' },
    value: 32.5,
    valueHistory: [
      { date: '2025-01-01', value: 25 },
      { date: today(), value: 32.5 },
    ],
  })
})

it('leaves a value it would replace unselected', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, region: 'Burgundy', drinkFrom: 2025, drinkUntil: 2040 })]
  await lookUp()
  const dialog = await review()
  expect(pressed(dialog, 'Reject Region')).toBe('true')
  expect(pressed(dialog, 'Reject Drinking window')).toBe('true')
  expect(pressed(dialog, 'Accept Country')).toBe('true')
  expect(row(dialog, 'Region').textContent).toContain('Burgundy → Beaujolais')
  expect(row(dialog, 'Drinking window').textContent).toContain('2025–2040 → 2024–2035')
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ region: 'Burgundy', country: 'France', drinkFrom: 2025, drinkUntil: 2040 })
})

it('applies nothing on cancel', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }))

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('')
  await save()
  expect(store.wines[0]).toMatchObject({ region: '', country: '', value: 25, drinkFrom: null })
})

it('rejects every row with Reject all', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Reject all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByLabelText<HTMLInputElement>('Country').value).toBe('')
})

it('keeps the form inert while the review is open', async () => {
  await lookUp()
  await review()
  expect(screen.getByLabelText('Region').closest('[inert]')).not.toBeNull()
  await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByLabelText('Region').closest('[inert]')).toBeNull()
})

it('edits a value before applying it', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Appellation' }))
  const input = dialog.getByRole('textbox', { name: 'Appellation' })
  await fireEvent.input(input, { target: { value: 'Morgon Côte du Py' } })
  await fireEvent.keyDown(input, { key: 'Enter' })
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByLabelText<HTMLInputElement>('Appellation').value).toBe('Morgon Côte du Py')
})

it('drops a pending answer once the form closes', async () => {
  await lookUp()
  await fireEvent.click(button('Cancel'))
  respond!()
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('dialog')).toBeNull()
})

it('drops a pending answer once saving starts', async () => {
  await lookUp()
  let finish!: () => void
  vi.mocked(db.putWine).mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  await fireEvent.click(button('Save'))
  respond!()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByRole('dialog')).toBeNull()
  finish()
})

it('starts a second lookup from what the form has now', async () => {
  await lookUp()
  let dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await ask()
  respond!()

  expect(await screen.findByText('No new details found.')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()

  reply = ok({ ...answer, value: { ...answer.value, perBottle: 40 } })
  await ask()
  dialog = await review()
  expect(row(dialog, 'Value per bottle').textContent).toMatch(/32\.50.*→.*40\.00/)
  expect(pressed(dialog, 'Accept Value per bottle')).toBe('false')
})

it('says when nothing new is found', async () => {
  store.wines = [
    makeWine({
      name: 'Côte du Py',
      producer: 'Foillard',
      vintage: 2022,
      region: 'Beaujolais',
      appellation: 'Morgon',
      country: 'France',
      value: 32.5,
      drinkFrom: 2024,
      drinkUntil: 2035,
      servingMinC: 14,
      servingMaxC: 16,
      windowSource: { kind: 'merchant', url: 'https://shop.example/py' },
    }),
  ]
  await lookUp()
  respond!()

  expect(await screen.findByText('No new details found.')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('is unavailable offline until the connection comes back', async () => {
  vi.stubGlobal('navigator', { ...navigator, onLine: false })
  await edit()
  expect(button('Look up details online').disabled).toBe(true)
  expect(screen.getByText('You are offline. Look up the details once you are back online.')).toBeTruthy()

  await fireEvent(window, new Event('online'))
  expect(button('Look up details online').disabled).toBe(false)
  expect(screen.queryByText('You are offline. Look up the details once you are back online.')).toBeNull()
})

it('needs a name or a producer', async () => {
  store.wines = [makeWine({ name: '', producer: '', vintage: 2022 })]
  await edit()
  expect(button('Look up details online').disabled).toBe(true)
  await fireEvent.input(screen.getByLabelText('Producer'), { target: { value: 'Foillard' } })
  expect(button('Look up details online').disabled).toBe(false)
})

it('shows why a lookup failed, with the LWIN code still proposed', async () => {
  vi.mocked(matchLwin).mockImplementation(async (drafts) => drafts.map(() => [{ wine: morgon, score: 1 }]))
  reply = unauthorized
  await lookUp()
  const dialog = await review()
  expect(screen.getByText(rejected)).toBeTruthy()
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ lwin: '1234567', value: 25 })
})

it('proposes the site and designation a coded wine has in LWIN', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, lwin: '1234567' })]
  vi.mocked(findLwin).mockImplementation(async (codes) => codes.map(() => ({ ...morgon, site: 'Côte du Py', designation: 'AOP' })))
  reply = ok({ ...answer, site: null, designation: null })
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(findLwin).toHaveBeenCalledWith(['1234567'])
  expect(matchLwin).not.toHaveBeenCalled()
  expect(store.wines[0]).toMatchObject({ lwin: '1234567', site: 'Côte du Py', designation: 'AOP' })
})

it('marks a typical blend on the grapes it found', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: null }], confidence: 'typical-blend', sourceUrl: null } })
  await lookUp()
  const dialog = await review()

  expect(row(dialog, 'Grapes').textContent).toContain('Typical blend for this appellation — not confirmed for this wine.')
})

it('keeps grapes typed while the lookup is pending', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: null }], confidence: 'typical-blend', sourceUrl: null } })
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Grapes'), { target: { value: 'Merlot' } })
  const dialog = await review()
  expect(dialog.queryByRole('button', { name: 'Accept Grapes', pressed: true })).toBeNull()
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByRole('button', { name: 'Remove Merlot' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Remove Gamay' })).toBeNull()
})

it('leaves a grape being typed alone when the lookup finds nothing', async () => {
  reply = unauthorized
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Grapes'), { target: { value: 'Mer' } })
  respond!()
  await screen.findByText(rejected)

  expect(screen.queryByRole('button', { name: 'Remove Mer' })).toBeNull()
  expect(screen.getByLabelText<HTMLInputElement>('Grapes').value).toBe('Mer')
})

it('drops a pending grape lookup once its review opens', async () => {
  const answers: ((r: Response) => void)[] = []
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => answers.push(resolve)))
  await edit()
  await fireEvent.click(button('Look up grapes online'))
  await fireEvent.click(button('Look up details online'))
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  answers[1](ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: 100 }], confidence: 'printed-source', sourceUrl: null } })())
  const dialog = within(await screen.findByRole('dialog', { name: 'Found online' }))
  answers[0](sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ grapes: [{ name: 'Merlot', percent: 100 }], confidence: 'printed-source', sourceUrl: null }) }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(screen.queryByRole('button', { name: 'Remove Merlot', hidden: true })).toBeNull()
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByRole('button', { name: 'Remove Gamay' })).toBeTruthy()
})

it('links the grapes row to the page that states them', async () => {
  reply = ok({
    ...answer,
    grapes: { grapes: [{ name: 'Gamay', percent: 100 }], confidence: 'printed-source', sourceUrl: 'https://foillard.example/py' },
  })
  await lookUp()
  const dialog = await review()

  const grapes = row(dialog, 'Grapes')
  expect(grapes.textContent).toContain('foillard.example')
  expect(grapes.textContent).toContain('none → Gamay 100%')
  expect(grapes.textContent).not.toContain('Typical blend')
})

it('shows the peak years of the window the wine has', async () => {
  store.wines = [
    makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, drinkFrom: 2025, peakFrom: 2028, peakUntil: 2032, drinkUntil: 2040 }),
  ]
  await lookUp()
  const dialog = await review()

  expect(row(dialog, 'Drinking window').textContent).toContain('2025–2040 · peak 2028–2032 → 2024–2035')
})

it('applies a value still being edited', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Region' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Region' }), { target: { value: 'Beaujolais-Villages' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Beaujolais-Villages')
})

it('keeps the review open when the value being edited is invalid', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: 100 }], confidence: 'printed-source', sourceUrl: null } })
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Grapes' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Grapes' }), { target: { value: 'Gamay 60, 5%' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(dialog.getByRole('textbox', { name: 'Grapes' }).getAttribute('aria-invalid')).toBe('true')
})

it('shows the window as it would be saved', async () => {
  store.wines = [
    makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, drinkFrom: 2025, drinkUntil: 2040, servingMinC: 14, servingMaxC: 16 }),
  ]
  reply = ok({ ...answer, aging: { ...answer.aging, drinkFrom: null, drinkUntil: null, servingMinC: 15, servingMaxC: 17 } })
  await lookUp()
  const dialog = await review()

  expect(row(dialog, 'Drinking window').textContent).toMatch(/2025–2040 · 14–16 °C → 2025–2040 · 15–17 °C/)
})

it('drops a pending answer once the wine it asked about changes', async () => {
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Vintage'), { target: { value: '2015' } })
  respond!()
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('dialog')).toBeNull()
})

it('leaves the value unselected while prices are hidden', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022 })]
  settings.hidePrices = true
  await lookUp()
  const dialog = await review()

  expect(pressed(dialog, 'Accept Value per bottle')).toBe('false')
})

it('stays open when tapped outside', async () => {
  await lookUp()
  await review()
  await fireEvent.click(document.querySelector('.scrim')!)

  expect(screen.getByRole('dialog')).toBeTruthy()
})

it('drops a pending answer once the bottle size changes', async () => {
  await lookUp()
  await fireEvent.change(screen.getByLabelText('Bottle size'), { target: { value: '150' } })
  respond!()
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('dialog')).toBeNull()
})

it('saves the serving range shown after two one-sided lookups', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, servingMinC: 16, servingMaxC: 18 })]
  const temperature = (servingMinC: number | null, servingMaxC: number | null) =>
    ok({ ...answer, aging: { ...answer.aging, drinkFrom: null, drinkUntil: null, servingMinC, servingMaxC } })
  reply = temperature(null, 12)
  await lookUp()
  let dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Drinking window' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  reply = temperature(14, null)
  await ask()
  dialog = await review()
  expect(row(dialog, 'Drinking window').textContent).toMatch(/12–16 °C → 14–16 °C/)
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Drinking window' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ servingMinC: 14, servingMaxC: 16 })
})

it('saves the whole serving range a lookup changed when another save moved it meanwhile', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, servingMinC: 16, servingMaxC: 18 })]
  reply = ok({ ...answer, aging: { ...answer.aging, drinkFrom: null, drinkUntil: null, servingMinC: 17, servingMaxC: null } })
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Drinking window' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await patchWine('w1', () => ({ servingMinC: 10, servingMaxC: 12 }))
  await save()

  expect(store.wines[0]).toMatchObject({ servingMinC: 17, servingMaxC: 18 })
})

it('shows an unknown color as none, preselected', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, color: 'other' })]
  reply = ok({ ...answer, color: 'red' })
  await lookUp()
  const dialog = await review()

  expect(row(dialog, 'Type').textContent).toMatch(/none\s*→\s*Red/)
  expect(pressed(dialog, 'Accept Type')).toBe('true')
})

it('reviews the window and value against the form after a later lookup corrects the place', async () => {
  await lookUp()
  let dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  reply = ok({ ...answer, appellation: 'Fleurie', aging: { ...answer.aging, drinkUntil: 2038 }, value: { ...answer.value, perBottle: 40 } })
  await ask()
  dialog = await review()
  expect(row(dialog, 'Drinking window').textContent).toContain('2024–2035 · 14–16 °C → 2024–2038 · 14–16 °C')
  expect(row(dialog, 'Value per bottle').textContent).toMatch(/32\.50.*→.*40\.00/)
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', drinkUntil: 2038, value: 40 })
})

it('keeps the window and value a later lookup repeats while it corrects the place', async () => {
  await lookUp()
  let dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  reply = ok({ ...answer, appellation: 'Fleurie' })
  await ask()
  dialog = await review()
  expect(dialog.getAllByRole('listitem')).toHaveLength(1)
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Appellation' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', drinkFrom: 2024, drinkUntil: 2035, value: 32.5 })
})

it('saves the serving range previewed when Apply commits an open editor', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, servingMinC: 16, servingMaxC: 18 })]
  const temperature = (servingMinC: number | null, servingMaxC: number | null) => ({
    ...answer,
    aging: { ...answer.aging, drinkFrom: null, drinkUntil: null, servingMinC, servingMaxC },
  })
  reply = ok(temperature(null, 12))
  await lookUp()
  let dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Drinking window' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  reply = ok({ ...temperature(14, null), appellation: 'Fleurie' })
  await ask()
  dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept Drinking window' }))
  expect(row(dialog, 'Drinking window').textContent).toMatch(/12–16 °C → 14–16 °C/)
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Appellation' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Appellation' }), { target: { value: 'Fleurie' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', servingMinC: 14, servingMaxC: 16 })
})

it('closes only the review on Back, keeping the unsaved form', async () => {
  await edit()
  await fireEvent.input(screen.getByLabelText('Country'), { target: { value: 'Italia' } })
  await ask()
  await review()
  history.back()

  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByLabelText<HTMLInputElement>('Country').value).toBe('Italia')
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('')
})

it('leaves no history entry once the review is applied', async () => {
  await lookUp()
  const dialog = await review()
  const opened = history.state
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  // Back to the edit view's entry.
  await vi.waitFor(() => expect(history.state).toMatchObject({ depth: opened.depth - 1, overlay: expect.not.stringMatching(opened.overlay) }))
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Beaujolais')
})

it('keeps a value being edited on Accept all', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Region' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Region' }), { target: { value: 'Beaujolais-Villages' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Beaujolais-Villages')
})

it('keeps a row cleared in its editor rejected on Accept all', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Region' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Region' }), { target: { value: '' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))

  expect(pressed(dialog, 'Accept Region')).toBe('false')
  expect(pressed(dialog, 'Accept Appellation')).toBe('true')
})

it('drops the grapes source while the grapes are edited', async () => {
  reply = ok({
    ...answer,
    grapes: { grapes: [{ name: 'Gamay', percent: 100 }], confidence: 'printed-source', sourceUrl: 'https://foillard.example/py' },
  })
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Grapes' }))
  const input = dialog.getByRole('textbox', { name: 'Grapes' })
  await fireEvent.input(input, { target: { value: 'Merlot 100%' } })
  await fireEvent.keyDown(input, { key: 'Enter' })

  expect(row(dialog, 'Grapes').textContent).not.toContain('foillard.example')
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Grapes' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Grapes' }), { target: { value: 'Gamay 100%' } })
  await fireEvent.keyDown(dialog.getByRole('textbox', { name: 'Grapes' }), { key: 'Enter' })
  expect(row(dialog, 'Grapes').textContent).toContain('foillard.example')
})

it('frees the button at once when the wine changes during a lookup', async () => {
  await lookUp()
  expect(button('Looking up details…').disabled).toBe(true)
  await fireEvent.input(screen.getByLabelText('Vintage'), { target: { value: '2015' } })

  expect(button('Look up details online').disabled).toBe(false)
})

it('drops an answer once the appellation is corrected', async () => {
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Appellation'), { target: { value: 'Fleurie' } })
  respond!()
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps the applied window and value once the appellation is corrected', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await fireEvent.input(screen.getByLabelText('Appellation'), { target: { value: 'Fleurie' } })
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', value: 32.5, drinkFrom: 2024, drinkUntil: 2035 })
})

it('applies an appellation corrected in the review with the window and value', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Edit Appellation' }))
  await fireEvent.input(dialog.getByRole('textbox', { name: 'Appellation' }), { target: { value: 'Fleurie' } })
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', value: 32.5, drinkFrom: 2024, drinkUntil: 2035 })
})

it('clears the lookup message once the wine changes', async () => {
  store.wines = [
    makeWine({
      name: 'Côte du Py',
      producer: 'Foillard',
      vintage: 2022,
      region: 'Beaujolais',
      appellation: 'Morgon',
      country: 'France',
      value: 32.5,
      drinkFrom: 2024,
      drinkUntil: 2035,
      servingMinC: 14,
      servingMaxC: 16,
      windowSource: { kind: 'merchant', url: 'https://shop.example/py' },
    }),
  ]
  await lookUp()
  respond!()
  await screen.findByText('No new details found.')
  await fireEvent.input(screen.getByLabelText('Wine name'), { target: { value: 'Morgon' } })

  expect(screen.queryByText('No new details found.')).toBeNull()
})

it('clears the lookup message once a review is applied', async () => {
  vi.mocked(matchLwin).mockImplementation(async (drafts) => drafts.map(() => [{ wine: morgon, score: 1 }]))
  reply = unauthorized
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))

  expect(screen.queryByText(rejected)).toBeNull()
})

it('keeps a profile changed meanwhile when saving after a stale save', async () => {
  await lookUp()
  const dialog = await review()
  await fireEvent.click(dialog.getByRole('button', { name: 'Accept all' }))
  await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  const profile = { body: 7, tannin: 6, sweetness: 0, acidity: 5, fizz: 0 }
  const wines = [{ ...$state.snapshot(store.wines[0]), profile, decantMinutes: 45 }]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])
  await fireEvent.click(button('Save'))
  expect(await screen.findByText('Something changed in the meantime. Check and try again.')).toBeTruthy()
  await save()

  expect(store.wines[0]).toMatchObject({ profile, decantMinutes: 45, drinkFrom: 2024, value: 32.5 })
})
