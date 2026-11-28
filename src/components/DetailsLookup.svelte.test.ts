import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import * as db from '../lib/db'
import { today } from '../lib/due'
import type { DetailsLookup } from '../lib/extract'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import { makeWine, sse } from '../lib/testing'
import WineDetail from './WineDetail.svelte'

vi.mock('../lib/db')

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

beforeEach(() => {
  vi.resetAllMocks()
  respond = undefined
  vi.mocked(db.putWine).mockResolvedValue()
  vi.mocked(db.getLwin).mockResolvedValue(undefined)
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
  vi.stubGlobal('fetch', (_url: string) => new Promise<Response>((resolve) => (respond = () => resolve(sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] })))))
})

const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: label })

async function lookUp() {
  render(WineDetail, { wineId: 'w1', onclose: () => {} })
  await fireEvent.click(button('Edit wine'))
  await fireEvent.click(button('Look up details online'))
  await vi.waitFor(() => expect(respond).toBeDefined())
}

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
