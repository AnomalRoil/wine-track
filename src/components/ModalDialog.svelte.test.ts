import { fireEvent, render, screen } from '@testing-library/svelte'
import { createRawSnippet, flushSync, mount, unmount } from 'svelte'
import { beforeEach, expect, it, vi } from 'vitest'
import { settings } from '../lib/settings.svelte'
import KeyDialog from './KeyDialog.svelte'
import ModalDialog from './ModalDialog.svelte'

beforeEach(() => {
  settings.locale = 'en'
  settings.apiKey = ''
})

it('removes inert from the page when KeyDialog unmounts without popstate', () => {
  const page = document.createElement('div')
  const opener = document.createElement('button')
  page.append(opener)
  document.body.append(page)
  let dialog: Record<string, unknown> | null = null
  try {
    dialog = mount(KeyDialog, {
      target: document.body,
      props: { opener, hint: 'h1', onclose: () => {} },
    })
    flushSync()
    expect(page.hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('dialog', { name: 'Add an API key' })).toBeTruthy()

    unmount(dialog)
    dialog = null

    expect(page.hasAttribute('inert')).toBe(false)
    expect(screen.queryByRole('dialog')).toBeNull()
  } finally {
    if (dialog) unmount(dialog)
    page.remove()
  }
})

it('closes on scrim click only when closeOnScrim is enabled and respects onEscape', async () => {
  const onclose = vi.fn()
  let consumeEscape = true
  const children = createRawSnippet(() => ({ render: () => '<h2 id="m-title">Title</h2>' }))
  const { unmount: unmountDialog } = render(ModalDialog, {
    labelledBy: 'm-title',
    closeOnScrim: false,
    onclose,
    onEscape: () => consumeEscape,
    children,
  })

  await fireEvent.click(document.querySelector('.scrim')!)
  expect(onclose).not.toHaveBeenCalled()

  await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(onclose).not.toHaveBeenCalled()

  consumeEscape = false
  await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(onclose).toHaveBeenCalledOnce()
  unmountDialog()

  const onclose2 = vi.fn()
  const { unmount: unmountDialog2 } = render(ModalDialog, {
    labelledBy: 'm-title',
    closeOnScrim: true,
    onclose: onclose2,
    children,
  })
  await fireEvent.click(document.querySelector('.scrim')!)
  expect(onclose2).toHaveBeenCalledOnce()
  unmountDialog2()
})
