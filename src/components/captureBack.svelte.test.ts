import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import CaptureFlow from './CaptureFlow.svelte'

vi.mock('../lib/db')
vi.mock('../lib/lwinData.svelte', () => ({ initLwin: vi.fn(async () => {}), searchLwin: vi.fn(async () => []), matchLwin: vi.fn(), findLwin: vi.fn(), lwinDesignations: vi.fn(async () => []) }))

beforeEach(() => {
  settings.locale = 'en'
  Object.assign(store, { wines: [], tastings: [], cellars: [{ id: 'home', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [], restoring: false })
})

const button = (label: string) => screen.getByRole<HTMLButtonElement>('button', { name: label })

/** Waits for the entry of the overlay opened last. */
const overlayShown = () => vi.waitFor(() => expect(history.state?.overlay).toBeTruthy())

it('asks before Back drops a draft, then goes back to the start screen', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  render(CaptureFlow, { onsaved: vi.fn() })
  await fireEvent.click(button('Enter manually'))
  await fireEvent.input(screen.getByLabelText('Producer'), { target: { value: 'Dauvissat' } })
  await overlayShown()

  history.back()
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(screen.getByLabelText<HTMLInputElement>('Producer').value).toBe('Dauvissat')

  confirm.mockReturnValue(true)
  history.back()
  expect(await screen.findByRole('button', { name: 'Enter manually' })).toBeTruthy()
  confirm.mockRestore()
})

it('closes a capture into a cellar on Back without asking when nothing was entered', async () => {
  const confirm = vi.spyOn(window, 'confirm')
  const oncancel = vi.fn()
  render(CaptureFlow, { onsaved: vi.fn(), intoCellar: 'home', oncancel })
  await overlayShown()

  history.back()
  await vi.waitFor(() => expect(oncancel).toHaveBeenCalledOnce())
  expect(confirm).not.toHaveBeenCalled()
  confirm.mockRestore()
})

it('asks before Back drops tasting input alone', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  render(CaptureFlow, { onsaved: vi.fn() })
  await fireEvent.click(button('Enter manually'))
  await fireEvent.click(button('Just tasted'))
  await fireEvent.input(screen.getByLabelText('Place'), { target: { value: 'Chez Anna' } })
  await overlayShown()

  history.back()
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(screen.getByLabelText<HTMLInputElement>('Place').value).toBe('Chez Anna')
  confirm.mockRestore()
})
