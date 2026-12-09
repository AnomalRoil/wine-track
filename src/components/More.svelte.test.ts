import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { MORE_SCREENS } from '../lib/screens'
import { settings } from '../lib/settings.svelte'
import { APP_VERSION } from '../lib/version'
import More from './More.svelte'

beforeEach(() => {
  settings.locale = 'en'
})

it('renders the localized title and app version in the header', () => {
  const { container } = render(More, { onselect: () => {} })
  const header = container.querySelector('header')
  expect(header?.querySelector('h1')?.textContent).toBe('More')
  expect(APP_VERSION.length).toBeGreaterThan(0)
  expect(header?.querySelector('.version')?.textContent).toBe(APP_VERSION)
})

it('renders the French Plus title alongside the version', () => {
  settings.locale = 'fr'
  const { container } = render(More, { onselect: () => {} })
  const header = container.querySelector('header')
  expect(header?.querySelector('h1')?.textContent).toBe('Plus')
  expect(header?.querySelector('.version')?.textContent).toBe(APP_VERSION)
})

it('invokes onselect when a screen item is clicked', async () => {
  const onselect = vi.fn()
  render(More, { onselect })
  await fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(onselect).toHaveBeenCalledWith(MORE_SCREENS.find((s) => s.id === 'settings'))
})
