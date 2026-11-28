import { fireEvent, render, screen } from '@testing-library/svelte'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as db from '../lib/db'
import { today } from '../lib/due'
import type { DetailsLookup } from '../lib/extract'
import type { LwinWine } from '../lib/lwin'
import { matchLwin } from '../lib/lwinData.svelte'
import { settings } from '../lib/settings.svelte'
import { restore, store } from '../lib/store.svelte'
import { makeWine, sse } from '../lib/testing'
import WineDetail from './WineDetail.svelte'

vi.mock('../lib/db')
vi.mock('../lib/lwinData.svelte', async (original) => ({ ...(await original<typeof import('../lib/lwinData.svelte')>()), matchLwin: vi.fn() }))

const home = { id: 'home', name: '', position: 0, storage: {} }

const answer: DetailsLookup = {
  grapes: { grapes: [], confidence: 'unknown', sourceUrl: null },
  region: 'Beaujolais',
  appellation: 'Morgon',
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
}

beforeEach(() => {
  vi.resetAllMocks()
  respond = undefined
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.getLwin).mockResolvedValue(undefined)
  vi.mocked(matchLwin).mockImplementation(async (drafts) => drafts.map(() => []))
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

const found = 'Review each suggestion. Accepted ones are saved with the wine.'
const rejected = 'The API rejected your key. Check it in Settings.'

async function save() {
  await fireEvent.click(button('Save'))
  await vi.waitFor(() => expect(screen.queryByLabelText('Wine name')).toBeNull())
}

it('fills the accepted fields and window, and leaves what was rejected', async () => {
  await lookUp()
  respond!()
  await screen.findByText('Review each suggestion. Accepted ones are saved with the wine.')

  await fireEvent.click(button('Accept Region'))
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Beaujolais')
  await fireEvent.click(button('Reject Appellation'))
  expect(screen.getByLabelText<HTMLInputElement>('Appellation').value).toBe('')
  await fireEvent.click(button('Accept Drinking window'))
  await fireEvent.click(button('Reject Value per bottle'))
  await save()

  expect(store.wines[0]).toMatchObject({
    region: 'Beaujolais',
    appellation: '',
    country: '',
    drinkFrom: 2024,
    drinkUntil: 2035,
    windowSource: { kind: 'merchant', url: 'https://shop.example/py' },
    value: 25,
    valueHistory: [{ date: '2025-01-01', value: 25 }],
  })
})

it('records an accepted value in the history with today’s date', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await save()

  expect(store.wines[0]).toMatchObject({
    value: 32.5,
    valueHistory: [{ date: '2025-01-01', value: 25 }, { date: today(), value: 32.5 }],
    drinkFrom: null,
    region: '',
  })
})

it('restores a field when its accepted suggestion is rejected again', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept all' }))
  expect(screen.getByLabelText<HTMLInputElement>('Country').value).toBe('France')
  await fireEvent.click(button('Reject all'))
  expect(screen.getByLabelText<HTMLInputElement>('Country').value).toBe('')
  await save()

  expect(store.wines[0]).toMatchObject({ country: '', value: 25, drinkFrom: null })
})

it('drops a pending answer once the vintage changes', async () => {
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Vintage'), { target: { value: '2023' } })
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('button', { name: 'Accept Region' })).toBeNull()
  expect(screen.queryByText('Review each suggestion. Accepted ones are saved with the wine.')).toBeNull()
})

it('drops the window and value found once the bottle size changes', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(button('Accept Drinking window'))
  await fireEvent.change(screen.getByLabelText('Bottle size'), { target: { value: '150' } })
  expect(screen.queryByRole('button', { name: 'Reject Value per bottle' })).toBeNull()
  await save()

  expect(store.wines[0]).toMatchObject({ sizeCl: 150, value: 25, drinkFrom: null })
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

it('shows why a lookup failed, with the LWIN code still suggested', async () => {
  vi.mocked(matchLwin).mockImplementation(async (drafts) => drafts.map(() => [{ wine: morgon, score: 1 }]))
  reply = unauthorized
  await lookUp()
  respond!()

  expect(await screen.findByText(rejected)).toBeTruthy()
  await fireEvent.click(button('Accept LWIN code'))
  await save()
  expect(store.wines[0]).toMatchObject({ lwin: '1234567', value: 25 })
})

it('keeps the suggestions under review when a second lookup fails', async () => {
  await lookUp()
  respond!()
  await screen.findByText(found)
  reply = unauthorized
  await ask()
  respond!()

  expect(await screen.findByText(rejected)).toBeTruthy()
  expect(button('Accept Region')).toBeTruthy()
  expect(button('Accept Value per bottle')).toBeTruthy()
})

it('keeps an accepted value when a second lookup finds the same', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await ask()
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))
  expect(screen.queryByRole('button', { name: 'Accept Value per bottle' })).toBeNull()
  await save()

  expect(store.wines[0]).toMatchObject({ value: 32.5 })
})

it('marks a typical blend on the grapes it suggests', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: null }], confidence: 'typical-blend', sourceUrl: null } })
  await lookUp()
  respond!()

  const row = (await screen.findByRole('button', { name: 'Accept Grapes' })).closest('.field')!
  expect(row.textContent).toContain('Typical blend for this appellation — not confirmed for this wine.')
})

it('links the grapes row to the page that states them', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: 100 }], confidence: 'printed-source', sourceUrl: 'https://foillard.example/py' } })
  await lookUp()
  respond!()

  const row = (await screen.findByRole('button', { name: 'Accept Grapes' })).closest('.field')!
  expect(row.textContent).toContain('foillard.example')
  expect(row.textContent).not.toContain('Typical blend')
})

it('finds nothing new when the wine already has the window and value', async () => {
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
  expect(screen.queryByRole('button', { name: 'Accept Drinking window' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Accept Value per bottle' })).toBeNull()
})

it('shows the window and value the wine has now', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, value: 25, drinkFrom: 2025, peakFrom: 2028, peakUntil: 2032, drinkUntil: 2040 })]
  await lookUp()
  respond!()
  const value = (await screen.findByRole('button', { name: 'Accept Value per bottle' })).closest('.field')!
  expect(value.textContent).toMatch(/now .*25/)
  const window = button('Accept Drinking window').closest('.field')!
  expect(window.textContent).toContain('now 2025–2040 · peak 2028–2032')
})

it('shows that a window with only peak years drops the drinking years', async () => {
  store.wines = [makeWine({ name: 'Côte du Py', producer: 'Foillard', vintage: 2022, drinkFrom: 2028, peakFrom: 2028, peakUntil: 2035, drinkUntil: 2035 })]
  reply = ok({ ...answer, aging: { ...answer.aging, drinkFrom: null, peakFrom: 2028, peakUntil: 2035, drinkUntil: null, servingMinC: null, servingMaxC: null } })
  await lookUp()
  respond!()
  const window = (await screen.findByRole('button', { name: 'Accept Drinking window' })).closest('.field')!
  expect(window.querySelector('.value')!.textContent).toBe('peak 2028–2035')
  expect(window.textContent).toContain('now 2028–2035 · peak 2028–2035')
})

it('restores a rejected field to what a concurrent change saved', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Region' }))
  const wines = [{ ...$state.snapshot(store.wines[0]), region: 'Burgundy' }]
  vi.mocked(db.loadAll).mockResolvedValue({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] })
  await restore({ wines, tastings: [], cellars: [home], movements: [], racks: [], placements: [] }, [])
  await fireEvent.click(button('Save'))
  await screen.findByText('Something changed in the meantime. Check and try again.')

  await fireEvent.click(button('Reject Region'))
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('Burgundy')
  await save()
  expect(store.wines[0].region).toBe('Burgundy')
})

it('keeps what was accepted when a second lookup finds less', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Region' }))
  await fireEvent.click(button('Accept Value per bottle'))
  reply = ok({ ...answer, value: { ...answer.value, confidence: 'unknown' } })
  await ask()
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))

  await fireEvent.click(button('Reject Region'))
  expect(screen.getByLabelText<HTMLInputElement>('Region').value).toBe('')
  await save()
  expect(store.wines[0]).toMatchObject({ region: '', value: 32.5 })
})

it('drops an answer once the appellation is corrected', async () => {
  await lookUp()
  await fireEvent.input(screen.getByLabelText('Appellation'), { target: { value: 'Fleurie' } })
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(screen.queryByRole('button', { name: 'Accept Region' })).toBeNull()
})

it('keeps the note of accepted grapes when a second lookup finds others', async () => {
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Gamay', percent: null }], confidence: 'typical-blend', sourceUrl: null } })
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Grapes' }))
  reply = ok({ ...answer, grapes: { grapes: [{ name: 'Pinot Noir', percent: 100 }], confidence: 'printed-source', sourceUrl: 'https://pinot.example/py' } })
  await ask()
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))

  const row = button('Reject Grapes').closest('.field')!
  expect(row.textContent).toContain('Gamay')
  expect(row.textContent).toContain('Typical blend for this appellation — not confirmed for this wine.')
  expect(row.textContent).not.toContain('pinot.example')
})

it('drops an accepted value when a second lookup finds the saved one', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  reply = ok({ ...answer, value: { ...answer.value, perBottle: 25 } })
  await ask()
  respond!()
  await vi.waitFor(() => expect(button('Look up details online').disabled).toBe(false))
  expect(screen.queryByRole('button', { name: 'Reject Value per bottle' })).toBeNull()
  await save()

  expect(store.wines[0]).toMatchObject({ value: 25, valueHistory: [{ date: '2025-01-01', value: 25 }] })
})

it('drops the window and value found once the appellation is corrected', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(button('Accept Drinking window'))
  await fireEvent.input(screen.getByLabelText('Appellation'), { target: { value: 'Fleurie' } })
  expect(screen.queryByRole('button', { name: 'Reject Value per bottle' })).toBeNull()
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', value: 25, drinkFrom: null })
})

it('keeps the window and value found when a place suggestion is accepted or rejected', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(button('Accept Drinking window'))
  await fireEvent.click(button('Accept Appellation'))
  await fireEvent.click(button('Accept Region'))
  await fireEvent.click(button('Reject Region'))
  expect(button('Reject Value per bottle')).toBeTruthy()
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Morgon', region: '', value: 32.5, drinkFrom: 2024 })
})

it('drops the window and value found once an appellation suggestion is edited', async () => {
  await lookUp()
  respond!()
  await fireEvent.click(await screen.findByRole('button', { name: 'Accept Value per bottle' }))
  await fireEvent.click(button('Accept Drinking window'))
  const review = button('Edit Appellation').closest('.details')!
  await fireEvent.click(button('Edit Appellation'))
  const input = review.querySelector('input')!
  await fireEvent.input(input, { target: { value: 'Fleurie' } })
  await fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.queryByRole('button', { name: 'Reject Value per bottle' })).toBeNull()
  await save()

  expect(store.wines[0]).toMatchObject({ appellation: 'Fleurie', value: 25, drinkFrom: null })
})
