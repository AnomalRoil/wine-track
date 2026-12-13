import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import { makeTasting, makeWine } from '../lib/testing'
import TastingsSection from './TastingsSection.svelte'

vi.mock('../lib/db')

beforeEach(() => {
  settings.locale = 'en'
  Object.assign(store, { wines: [makeWine()], tastings: [makeTasting()], cellars: [], movements: [], racks: [], placements: [], restoring: false })
})

it('drops the edit form entry when its tasting disappears', async () => {
  const tasting = makeTasting()
  const { rerender } = render(TastingsSection, { wineId: tasting.wineId, color: 'red', tastings: [tasting] })
  const depth = history.state?.depth ?? 0
  await fireEvent.click(screen.getByRole('button', { name: 'Edit tasting' }))
  await vi.waitFor(() => expect(history.state?.depth).toBe(depth + 1))

  await rerender({ tastings: [] })
  await vi.waitFor(() => expect(history.state?.depth ?? 0).toBe(depth))
})
