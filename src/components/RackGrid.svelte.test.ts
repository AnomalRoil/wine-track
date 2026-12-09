import { render, screen } from '@testing-library/svelte'
import { expect, it } from 'vitest'
import { settings } from '../lib/settings.svelte'
import { makeWine } from '../lib/testing'
import type { Placement, Rack, RackLayout } from '../lib/types'
import RackGrid from './RackGrid.svelte'

function draw(layout: RackLayout) {
  const rack: Rack = { id: 'r', cellarId: 'main', name: 'Wall', columns: 2, rows: 3, depth: 1, layout, position: 0 }
  const { container } = render(RackGrid, {
    rack, placements: new Map(), wines: new Map(), highlight: null, selected: null, layer: 0,
    onlayer: () => {}, onslot: () => {}, onedit: () => {}, onup: null,
  })
  return container
}

it('puts row A first in focus order and stacks rows upwards from it', () => {
  const container = draw('diamond-left')
  const slots = [...container.querySelectorAll('.slot')].map((e) => e.getAttribute('data-slot'))
  expect(slots).toEqual(['r/0/0/0', 'r/0/0/1', 'r/0/1/0', 'r/0/1/1', 'r/0/2/0', 'r/0/2/1'])
  expect(container.querySelector('.grid')?.classList.contains('diamond-left')).toBe(true)
})

it.each([
  ['diamond-left', ['', 'left', '']],
  ['diamond-right', ['', 'right', '']],
  ['lying', ['', '', '']],
] as const)('marks the shifted rows of a %s rack', (layout, want) => {
  const lines = [...draw(layout).querySelectorAll('.line:not(.numbers)')]
  expect(lines.map((l) => [...l.classList].filter((c) => c === 'left' || c === 'right').join(''))).toEqual(want)
})

it('counts only placements in this rack and shows per-layer highlight badges', () => {
  settings.locale = 'en'
  const rack: Rack = { id: 'r1', cellarId: 'main', name: 'Deep', columns: 2, rows: 1, depth: 2, layout: 'lying', position: 0 }
  const wine = makeWine({ id: 'w1', name: 'Margaux' })
  const pFront: Placement = { id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' }
  const pBack: Placement = { id: 'r1/1/0/1', rackId: 'r1', layer: 1, row: 0, column: 1, wineId: 'w1' }
  const pOther: Placement = { id: 'r2/0/0/0', rackId: 'r2', layer: 0, row: 0, column: 0, wineId: 'w1' }
  const placements = new Map([pFront, pBack, pOther].map((p) => [p.id, p]))
  render(RackGrid, {
    rack,
    placements,
    wines: new Map([[wine.id, wine]]),
    highlight: new Set(['w1']),
    selected: null,
    layer: 0,
    onlayer: () => {},
    onslot: () => {},
    onedit: () => {},
    onup: null,
  })
  expect(screen.getByText(/2 × 1 · 2 bottles/)).toBeTruthy()
  const frontBtn = screen.getByRole('button', { name: /Front/ })
  const backBtn = screen.getByRole('button', { name: /Back/ })
  expect(frontBtn.getAttribute('aria-pressed')).toBe('true')
  expect(backBtn.getAttribute('aria-pressed')).toBe('false')
  expect(frontBtn.textContent).toContain('1')
  expect(backBtn.textContent).toContain('1')
})
