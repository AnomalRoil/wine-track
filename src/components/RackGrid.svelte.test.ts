import { render } from '@testing-library/svelte'
import { expect, it } from 'vitest'
import type { Rack, RackLayout } from '../lib/types'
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
