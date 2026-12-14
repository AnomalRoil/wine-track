import { fireEvent, render, screen } from '@testing-library/svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from '../lib/db'
import { PHASES } from '../lib/aging'
import { emptyFilter, type FilterOptions } from '../lib/filters'
import { settings } from '../lib/settings.svelte'
import { store } from '../lib/store.svelte'
import { makeMovement, makeTasting, makeWine } from '../lib/testing'
import { WINE_COLORS, type Photo, type Rack } from '../lib/types'
import BottleSheet from './BottleSheet.svelte'
import CellarView from './CellarView.svelte'
import ColumnChart from './ColumnChart.svelte'
import FilterBar from './FilterBar.svelte'
import Journal from './Journal.svelte'
import LineChart from './LineChart.svelte'
import Overview from './Overview.svelte'
import RackGrid from './RackGrid.svelte'
import Settings from './Settings.svelte'
import SlotSheet from './SlotSheet.svelte'
import Stars from './Stars.svelte'
import StorageOverview from './StorageOverview.svelte'
import WineCard from './WineCard.svelte'
import WineHero from './WineHero.svelte'

vi.mock('../lib/db')

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(db.getLwin).mockResolvedValue(undefined)
  settings.locale = 'en'
  settings.hidePrices = false
  Object.assign(store, {
    wines: [],
    tastings: [],
    cellars: [{ id: 'home', name: 'Home', position: 0, storage: {} }],
    movements: [],
    racks: [],
    placements: [],
  })
})

describe('WineCard', () => {
  it('does not duplicate the producer in the subtitle when name is empty', () => {
    const wine = makeWine({ name: '', producer: 'Domaine Tempier', vintage: 2020 })
    const { container } = render(WineCard, { wine, rating: null, bottles: 2, onopen: () => {} })
    expect(container.querySelector('.name')?.textContent).toBe('Domaine Tempier')
    expect(container.querySelector('.sub')?.textContent).toBe('2020')
  })

  it('omits subtitle when name is empty and vintage is null', () => {
    const wine = makeWine({ name: '', producer: 'Domaine Tempier', vintage: null })
    const { container } = render(WineCard, { wine, rating: null, bottles: 1, onopen: () => {} })
    expect(container.querySelector('.name')?.textContent).toBe('Domaine Tempier')
    expect(container.querySelector('.sub')).toBeNull()
  })

  it('shows the designation as a tag', () => {
    const { container } = render(WineCard, { wine: makeWine({ designation: 'DOCG' }), rating: null, bottles: 1, onopen: () => {} })
    expect(container.querySelector('.meta .designation')?.textContent).toBe('DOCG')
  })

  it('marks a tasted-only wine in the count position', () => {
    render(WineCard, { wine: makeWine(), rating: 4, bottles: 0, tastedOnly: true, onopen: () => {} })
    expect(screen.getByRole('img', { name: 'Tasted only' })).toBeTruthy()
  })

  it('shows the bottle count over the marker', () => {
    const { container } = render(WineCard, { wine: makeWine(), rating: null, bottles: 2, tastedOnly: true, onopen: () => {} })
    expect(container.querySelector('.count')?.textContent).toBe('2')
    expect(screen.queryByRole('img', { name: 'Tasted only' })).toBeNull()
  })

  it('ignores late photo resolution after unmount and avoids leaking blob URLs', async () => {
    let resolvePhoto!: (p: Photo | undefined) => void
    vi.mocked(db.getPhoto).mockImplementation(() => new Promise((r) => (resolvePhoto = r)))
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-photo')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const wine = makeWine({ photoIds: ['p1'] })
    const { unmount } = render(WineCard, { wine, rating: null, bottles: 1, onopen: () => {} })
    unmount()

    resolvePhoto({ id: 'p1', blob: new Blob(['x']), thumb: new Blob(['t']) })
    await Promise.resolve()
    await Promise.resolve()

    expect(createUrl).not.toHaveBeenCalled()
    expect(revokeUrl).not.toHaveBeenCalled()
    createUrl.mockRestore()
    revokeUrl.mockRestore()
  })
})

function everyOption(): FilterOptions {
  return {
    owned: true,
    tasted: true,
    wished: true,
    colors: new Set(WINE_COLORS),
    phases: new Set(PHASES),
    grapes: new Set(),
    regions: new Set(),
    tags: new Set(),
    cellars: new Set(),
    vintage: true,
    maxRating: 5,
  }
}

describe('FilterBar', () => {
  it('renders only available options', async () => {
    const filter = $state({ ...emptyFilter(), tag: 'Gift' })
    const options: FilterOptions = {
      ...everyOption(),
      owned: false,
      wished: false,
      colors: new Set(['red']),
      phases: new Set(['youth']),
      grapes: new Set(['syrah']),
      regions: new Set(['cornas']),
      tags: new Set(['gift']),
      vintage: false,
      maxRating: 0,
    }
    const regions = [
      { name: 'Rhône', appellations: ['Cornas', 'Hermitage'] },
      { name: 'Loire', appellations: [] },
    ]
    const { container } = render(FilterBar, { filter, sort: 'recent', grapes: ['Gamay', 'Syrah'], regions, tags: ['Gift', 'Party'], options })
    const chips = [...container.querySelectorAll(':scope > .chips .chip')].map((b) => b.textContent?.trim())
    expect(chips).toEqual(['Tasted only', 'Red'])

    await fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const texts = (id: string) => [...container.querySelectorAll(`#${id} option`)].map((o) => o.textContent?.trim())
    expect(texts('grape')).toEqual(['Any grape', 'Syrah'])
    expect(texts('region')).toEqual(['Any region', 'Rhône', 'Cornas'])
    expect(texts('tag')).toEqual(['Any tag', 'Gift'])
    expect(container.querySelector('#vmin')).toBeNull()
    expect(container.querySelector('#minrating')).toBeNull()
    expect(screen.getAllByRole('group')[0].querySelectorAll('.chip').length).toBe(1)
  })

  it('keeps selected panel options that match nothing and are no longer listed', async () => {
    const none: FilterOptions = { ...everyOption(), owned: false, tasted: false, wished: false, colors: new Set(), phases: new Set(), vintage: false, maxRating: 0 }
    const filter = $state({ ...emptyFilter(), tag: 'Gift', grape: 'Gamay', region: 'Jura', cellarId: 'gone' })
    const { container } = render(FilterBar, { filter, grapes: [], regions: [], tags: [], options: none })

    await fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const texts = (id: string) => [...container.querySelectorAll(`#${id} option`)].map((o) => o.textContent?.trim())
    expect(texts('tag')).toEqual(['Any tag', 'Gift'])
    expect(texts('grape')).toEqual(['Any grape', 'Gamay'])
    expect(texts('region')).toEqual(['Any region', 'Jura'])
    expect(texts('cellar')).toEqual(['Any cellar', 'Deleted cellar'])
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeTruthy()
  })

  it('hides the filter toggle and chips when no option is left', () => {
    const none: FilterOptions = { ...everyOption(), owned: false, tasted: false, wished: false, colors: new Set(), phases: new Set(), vintage: false, maxRating: 0 }
    const { container } = render(FilterBar, { filter: emptyFilter(), grapes: [], regions: [], tags: [], options: none })
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull()
    expect(container.querySelector('.chip')).toBeNull()
  })

  it('supports minRating=0 clearing to null, setting 1, hides empty grapes, and shows collapsed active dot', async () => {
    const filter = $state(emptyFilter())
    const { container } = render(FilterBar, { filter, grapes: [], regions: [], tags: [], options: everyOption() })

    const toggle = screen.getByRole('button', { name: 'Filters' })
    expect(toggle.querySelector('.dot')).toBeNull()

    // Toggle chip exposes aria-pressed
    const owned = screen.getByRole('button', { name: 'In cellar' })
    expect(owned.getAttribute('aria-pressed')).toBe('false')
    await fireEvent.click(owned)
    expect(owned.getAttribute('aria-pressed')).toBe('true')

    // Expand filter panel
    await fireEvent.click(toggle)
    expect(container.querySelector('#grape')).toBeNull()
    expect(container.querySelector('label[for="phase-chips"]')).toBeNull()

    const slider = container.querySelector('#minrating') as HTMLInputElement
    expect(slider.min).toBe('0')
    expect(slider.value).toBe('0')

    await fireEvent.input(slider, { target: { value: '1' } })
    expect(screen.getByText('Min rating: 1')).toBeTruthy()

    // Collapse panel: dot indicator appears because minRating is active
    await fireEvent.click(toggle)
    expect(toggle.querySelector('.dot')).not.toBeNull()

    // Re-expand and clear back to 0 (null)
    await fireEvent.click(toggle)
    await fireEvent.input(container.querySelector('#minrating') as HTMLInputElement, { target: { value: '0' } })
    expect(screen.getByText('Min rating: —')).toBeTruthy()
  })

  it('turns off In cellar when Tasted only turns on, and back', async () => {
    const filter = $state(emptyFilter())
    render(FilterBar, { filter, grapes: [], regions: [], tags: [], options: everyOption() })
    const owned = screen.getByRole('button', { name: 'In cellar' })
    const tasted = screen.getByRole('button', { name: 'Tasted only' })

    await fireEvent.click(owned)
    await fireEvent.click(tasted)
    expect([owned.getAttribute('aria-pressed'), tasted.getAttribute('aria-pressed')]).toEqual(['false', 'true'])

    await fireEvent.click(owned)
    expect([owned.getAttribute('aria-pressed'), tasted.getAttribute('aria-pressed')]).toEqual(['true', 'false'])
  })
})

describe('CellarView', () => {
  it('clears stuck focus highlight when the focused wine is deleted and uses .chip.input', async () => {
    const wine = makeWine({ id: 'w1', name: 'Margaux', vintage: 2015 })
    const rack: Rack = { id: 'r1', cellarId: 'home', name: 'Wall', columns: 2, rows: 1, depth: 1, layout: 'lying', position: 0 }
    store.wines = [wine]
    store.racks = [rack]
    store.placements = [{ id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' }]

    const { container } = render(CellarView, { onopen: () => {}, focus: 'w1' })
    const chip = screen.getByRole('button', { name: /Showing Margaux 2015 · Producer/ })
    expect(chip.classList.contains('input')).toBe(true)
    expect(chip.classList.contains('active')).toBe(false)
    expect(screen.getByText('1 matching bottle')).toBeTruthy()

    // Delete the focused wine
    store.wines = []
    store.placements = []
    await vi.waitFor(() => {
      expect(screen.queryByText(/matching bottle/)).toBeNull()
      expect(container.querySelectorAll('.slot.dim')).toHaveLength(0)
    })
  })

  it('offers only the filter chips of wines in its racks', () => {
    const rack: Rack = { id: 'r1', cellarId: 'home', name: 'Wall', columns: 2, rows: 1, depth: 1, layout: 'lying', position: 0 }
    store.wines = [makeWine({ id: 'w1', color: 'red' }), makeWine({ id: 'w2', color: 'white', wished: true })]
    store.movements = [makeMovement({ id: 'm1', wineId: 'w1', cellarId: 'home' })]
    store.tastings = [makeTasting({ wineId: 'w2' })]
    store.racks = [rack]
    store.placements = [{ id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' }]

    const { container } = render(CellarView, { onopen: () => {} })
    const chips = [...container.querySelectorAll('.chips .chip')].map((b) => b.textContent?.trim())
    expect(chips).toEqual(['In cellar', 'Red'])
  })
})

describe('CellarView copy', () => {
  const rack: Rack = { id: 'r1', cellarId: 'home', name: 'Wall', columns: 3, rows: 1, depth: 2, layout: 'lying', position: 0 }
  const second: Rack = { ...rack, id: 'r2', name: 'Door', position: 1, depth: 1 }

  function setup(onoverlay?: (open: boolean) => void) {
    store.wines = [makeWine({ id: 'w1', name: 'Margaux', vintage: 2015 }), makeWine({ id: 'w2' })]
    store.racks = [rack, second]
    store.movements = [
      makeMovement({ id: 'a', wineId: 'w1', cellarId: 'home', unitPrice: 30, place: 'Lavinia' }),
      makeMovement({ id: 'b', wineId: 'w2', cellarId: 'home' }),
    ]
    store.placements = [
      { id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' },
      { id: 'r1/0/0/1', rackId: 'r1', layer: 0, row: 0, column: 1, wineId: 'w2' },
    ]
    vi.mocked(db.putMovements).mockResolvedValue()
    const view = render(CellarView, { onopen: () => {}, onoverlay })
    const slot = (id: string) => view.container.querySelector(`[data-slot="${id}"]`) as HTMLElement
    return { ...view, slot }
  }

  async function startCopy(slot: (id: string) => HTMLElement) {
    await fireEvent.click(slot('r1/0/0/0'))
    await fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(screen.getByText('Tap empty slots to add bottles of Margaux 2015 · Producer.')).toBeTruthy()
  }

  it('toggles empty slots across racks and layers and counts them', async () => {
    const { slot } = setup()
    await startCopy(slot)
    const confirm = screen.getByRole('button', { name: 'Add 0 bottles' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(slot('r1/0/0/0').classList.contains('selected')).toBe(true)

    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(slot('r2/0/0/0'))
    await fireEvent.click(slot('r1/0/0/1'))
    expect(screen.getByRole('button', { name: 'Add 2 bottles' })).toBeTruthy()
    expect(slot('r1/0/0/2').getAttribute('aria-pressed')).toBe('true')
    expect(slot('r1/0/0/1').getAttribute('aria-pressed')).toBe('false')

    await fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await fireEvent.click(slot('r1/1/0/1'))
    await fireEvent.click(slot('r2/0/0/0'))
    expect(screen.getByRole('button', { name: 'Add 2 bottles' })).toBeTruthy()
    expect(slot('r2/0/0/0').getAttribute('aria-pressed')).toBe('false')
  })

  it('reports a copy or move as an overlay, so the Add bottle button hides', async () => {
    let overlay = false
    const { slot } = setup((open) => (overlay = open))
    await startCopy(slot)
    expect(overlay).toBe(true)
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(overlay).toBe(false)

    await fireEvent.click(slot('r1/0/0/0'))
    await fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByText(/Tap the new slot/)).toBeTruthy()
    expect(overlay).toBe(true)
  })

  it('writes nothing on Cancel or Escape', async () => {
    const { slot } = setup()
    await startCopy(slot)
    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(/Tap empty slots/)).toBeNull()
    expect(slot('r1/0/0/2').hasAttribute('aria-pressed')).toBe(false)

    await startCopy(slot)
    await fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText(/Tap empty slots/)).toBeNull()
    expect(db.putMovements).not.toHaveBeenCalled()
    expect(store.movements).toHaveLength(2)
  })

  it('ends on Back without writing and stays in the cellar', async () => {
    // Earlier tests leave copies open on unmount, whose entries drop asynchronously.
    await vi.waitFor(() => expect(history.state?.overlay).toBeFalsy())
    const depth = history.state?.depth ?? 0
    const { slot } = setup()
    await startCopy(slot)
    await fireEvent.click(slot('r1/0/0/2'))
    await vi.waitFor(() => expect(history.state?.overlay).toBeTruthy())

    history.back()
    await vi.waitFor(() => expect(screen.queryByText(/Tap empty slots/)).toBeNull())
    await vi.waitFor(() => expect(history.state?.depth ?? 0).toBe(depth))
    expect(slot('r1/0/0/2').hasAttribute('aria-pressed')).toBe(false)
    expect(db.putMovements).not.toHaveBeenCalled()
  })

  it('keeps copying on Escape in a text field or the rack form', async () => {
    const { slot } = setup()
    await startCopy(slot)
    await fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
    expect(screen.getByText(/Tap empty slots/)).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: 'Add a rack' }))
    await fireEvent.keyDown(window, { key: 'Escape' })
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText(/Tap empty slots/)).toBeTruthy()
  })

  it('adds the picked bottles to the stock in one write', async () => {
    const { slot } = setup()
    await startCopy(slot)
    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(slot('r2/0/0/1'))
    await fireEvent.click(screen.getByRole('button', { name: 'Add 2 bottles' }))

    await vi.waitFor(() => expect(screen.queryByText(/Tap empty slots/)).toBeNull())
    expect(db.putMovements).toHaveBeenCalledTimes(1)
    const [movements, freed, placed] = vi.mocked(db.putMovements).mock.calls[0]
    expect(movements).toEqual([expect.objectContaining({ wineId: 'w1', kind: 'add', quantity: 2, cellarId: 'home', unitPrice: 30, place: 'Lavinia', note: '' })])
    expect(freed).toEqual([])
    expect(placed!.map((p) => [p.id, p.wineId])).toEqual([['r1/0/0/2', 'w1'], ['r2/0/0/1', 'w1']])
    expect(slot('r2/0/0/1').getAttribute('aria-label')).toBe('A2: Margaux 2015 · Producer')
  })

  it('keeps the selection when a picked slot was filled meanwhile', async () => {
    const { slot } = setup()
    await startCopy(slot)
    await fireEvent.click(slot('r1/0/0/2'))
    store.placements.push({ id: 'r1/0/0/2', rackId: 'r1', layer: 0, row: 0, column: 2, wineId: 'w2' })
    await fireEvent.click(screen.getByRole('button', { name: 'Add 1 bottle' }))

    await vi.waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(db.putMovements).not.toHaveBeenCalled()
    expect(slot('r1/0/0/2').getAttribute('aria-pressed')).toBe('true')
    await fireEvent.click(slot('r1/0/0/2'))
    expect(screen.getByRole('button', { name: 'Add 0 bottles' })).toBeTruthy()
  })
})

describe('CellarView move', () => {
  it('ends on Back without moving and stays in the cellar', async () => {
    // Earlier tests leave copies open on unmount, whose entries drop asynchronously.
    await vi.waitFor(() => expect(history.state?.overlay).toBeFalsy())
    const depth = history.state?.depth ?? 0
    store.wines = [makeWine({ id: 'w1', name: 'Margaux', vintage: 2015 })]
    store.racks = [{ id: 'r1', cellarId: 'home', name: 'Wall', columns: 2, rows: 1, depth: 1, layout: 'lying', position: 0 }]
    store.placements = [{ id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' }]
    const { container } = render(CellarView, { onopen: () => {} })
    const slot = (id: string) => container.querySelector(`[data-slot="${id}"]`) as HTMLElement
    await fireEvent.click(slot('r1/0/0/0'))
    await fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByText(/Tap the new slot/)).toBeTruthy()
    await vi.waitFor(() => expect(history.state?.overlay).toBeTruthy())
    history.back()
    await vi.waitFor(() => expect(screen.queryByText(/Tap the new slot/)).toBeNull())
    await vi.waitFor(() => expect(history.state?.depth ?? 0).toBe(depth))
    await fireEvent.click(slot('r1/0/0/1'))
    expect(db.updatePlacements).not.toHaveBeenCalled()
    expect(store.placements.map((p) => p.id)).toEqual(['r1/0/0/0'])
  })
})

describe('CellarView copy, interrupted', () => {
  const rack: Rack = { id: 'r1', cellarId: 'home', name: 'Wall', columns: 3, rows: 1, depth: 1, layout: 'lying', position: 0 }

  function setup() {
    store.wines = [makeWine({ id: 'w1', name: 'Margaux', vintage: 2015 }), makeWine({ id: 'w2', name: 'Musar' })]
    store.racks = [rack]
    store.movements = [makeMovement({ id: 'a', wineId: 'w1', cellarId: 'home' }), makeMovement({ id: 'b', wineId: 'w2', cellarId: 'home' })]
    store.placements = [
      { id: 'r1/0/0/0', rackId: 'r1', layer: 0, row: 0, column: 0, wineId: 'w1' },
      { id: 'r1/0/0/1', rackId: 'r1', layer: 0, row: 0, column: 1, wineId: 'w2' },
    ]
    const view = render(CellarView, { onopen: () => {} })
    const slot = (id: string) => view.container.querySelector(`[data-slot="${id}"]`) as HTMLElement
    const copyFrom = async (id: string) => {
      await fireEvent.click(slot(id))
      await fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    }
    return { ...view, slot, copyFrom }
  }

  it('shows the error and keeps the picks when the write fails', async () => {
    vi.mocked(db.putMovements).mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    const { slot, copyFrom } = setup()
    await copyFrom('r1/0/0/0')
    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(screen.getByRole('button', { name: 'Add 1 bottle' }))

    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The changes could not be saved. Try again.'))
    expect((screen.getByRole('button', { name: 'Add 1 bottle' }) as HTMLButtonElement).disabled).toBe(false)
    expect(slot('r1/0/0/2').getAttribute('aria-pressed')).toBe('true')
    expect(store.movements).toHaveLength(2)

    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await copyFrom('r1/0/0/1')
    await fireEvent.click(slot('r1/0/0/2'))
    expect((screen.getByRole('button', { name: 'Add 1 bottle' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('leaves a newer copy alone when an earlier write finishes', async () => {
    let finish = () => {}
    vi.mocked(db.putMovements).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const { slot, copyFrom } = setup()
    await copyFrom('r1/0/0/0')
    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(screen.getByRole('button', { name: 'Add 1 bottle' }))
    await vi.waitFor(() => expect(db.putMovements).toHaveBeenCalledTimes(1))

    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await copyFrom('r1/0/0/1')
    finish()

    await vi.waitFor(() => expect(store.placements).toHaveLength(3))
    expect(screen.getByText('Tap empty slots to add bottles of Musar 2020 · Producer.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add 0 bottles' })).toBeTruthy()
  })

  it('drops the picks a rack resize cut off', async () => {
    const { slot, copyFrom } = setup()
    await copyFrom('r1/0/0/0')
    await fireEvent.click(slot('r1/0/0/2'))
    expect(screen.getByText('1 slot picked')).toBeTruthy()

    store.racks = [{ ...rack, columns: 2 }]

    await vi.waitFor(() => expect(screen.getByText('0 slots picked')).toBeTruthy())
    expect((screen.getByRole('button', { name: 'Add 0 bottles' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('ends on switching cellar and on leaving the view', async () => {
    store.cellars.push({ id: 'cave', name: 'Cave', position: 1, storage: {} })
    const { slot, copyFrom, unmount } = setup()
    await copyFrom('r1/0/0/0')
    await fireEvent.click(slot('r1/0/0/2'))
    await fireEvent.click(screen.getByRole('button', { name: 'Cave' }))
    await fireEvent.click(screen.getByRole('button', { name: 'Home' }))
    expect(screen.queryByText(/Tap empty slots/)).toBeNull()
    expect(slot('r1/0/0/2').hasAttribute('aria-pressed')).toBe(false)

    await copyFrom('r1/0/0/0')
    unmount()
    render(CellarView, { onopen: () => {} })
    expect(screen.queryByText(/Tap empty slots/)).toBeNull()
    expect(db.putMovements).not.toHaveBeenCalled()
  })
})

describe('RackGrid', () => {
  it('does not dim picked slots under a highlight', () => {
    const rack: Rack = { id: 'r1', cellarId: 'home', name: '', columns: 2, rows: 1, depth: 1, layout: 'lying', position: 0 }
    const { container } = render(RackGrid, {
      rack,
      placements: new Map(),
      wines: new Map(),
      highlight: new Set(['w1']),
      selected: null,
      picked: { ids: new Set(['r1/0/0/0']), color: 'red' },
      layer: 0,
      onlayer: () => {},
      onslot: () => {},
      onedit: () => {},
      onup: null,
    })
    const slot = (id: string) => container.querySelector(`[data-slot="${id}"]`)!
    expect(slot('r1/0/0/0').classList.contains('dim')).toBe(false)
    expect(slot('r1/0/0/1').classList.contains('dim')).toBe(true)
  })
})

describe('SlotSheet', () => {
  it('shows the producer and vintage under each name and searches by producer', async () => {
    const musar = makeWine({ id: 'musar', name: 'Red', producer: 'Château Musar', vintage: 2015 })
    const others = [1, 2, 3, 4, 5].map((i) => makeWine({ id: `w${i}`, name: 'Red', producer: `Domaine ${i}`, vintage: 2020 }))
    const placeable = [musar, ...others].map((wine) => ({ wine, n: 1 }))
    const { container } = render(SlotSheet, { title: 'A1', placeable, onnew: () => {}, onpick: () => {}, onclose: () => {} })
    expect(container.querySelector('.pick .detail')?.textContent).toBe('Château Musar · 2015')

    await fireEvent.input(screen.getByRole('searchbox', { name: 'Search wines…' }), { target: { value: 'musar' } })
    const picks = [...container.querySelectorAll('.pick')]
    expect(picks.map((p) => p.querySelector('.detail')?.textContent)).toEqual(['Château Musar · 2015'])
  })
})

describe('WineHero', () => {
  it('shows the producer unless the name already contains it as whole words', () => {
    const { container, unmount } = render(WineHero, { wine: makeWine({ name: 'Cuvée Lotti', producer: 'Ott' }), photoUrl: null, onopen: () => {} })
    expect(container.querySelector('.producer')?.textContent).toBe('Ott')
    unmount()
    const named = render(WineHero, { wine: makeWine({ name: 'Domaine Ott Rosé', producer: 'Ott' }), photoUrl: null, onopen: () => {} })
    expect(named.container.querySelector('.producer')).toBeNull()
  })
})

describe('Overview', () => {
  it('hides Top added value when hidePrices is true', () => {
    const wine = makeWine({ id: 'w1', name: 'Latour', value: 200 })
    store.wines = [wine]
    store.movements = [makeMovement({ wineId: 'w1', cellarId: 'home', kind: 'add', quantity: 2, unitPrice: 100 })]

    settings.hidePrices = false
    const first = render(Overview, { onopen: () => {} })
    expect(screen.getByText('Top added value')).toBeTruthy()
    first.unmount()

    settings.hidePrices = true
    render(Overview, { onopen: () => {} })
    expect(screen.queryByText('Top added value')).toBeNull()
  })
})

describe('Overview with tastings only', () => {
  it('shows the ratings and empty stock charts', () => {
    store.wines = [makeWine()]
    store.tastings = [makeTasting({ rating: 4 })]
    render(Overview, { onopen: () => {} })

    expect(screen.queryByText('Add bottles or tastings to see statistics here.')).toBeNull()
    expect(screen.getByText('Ratings')).toBeTruthy()
    expect(screen.getByText('No bottles in stock.')).toBeTruthy()
    expect(screen.getByText('No bottles added or removed in this period.')).toBeTruthy()
    expect(screen.getByText('No bottles added yet.')).toBeTruthy()
    expect(screen.getByText('No bottle has gained value yet.')).toBeTruthy()
    expect(screen.getByText('No bottles drunk yet.')).toBeTruthy()
  })

  it('stays empty without bottles or tastings', () => {
    store.wines = [makeWine()]
    render(Overview, { onopen: () => {} })
    expect(screen.getByText('Add bottles or tastings to see statistics here.')).toBeTruthy()
  })
})

describe('Charts', () => {
  it('guards empty datasets in ColumnChart and LineChart without rendering NaN/Infinity', () => {
    const col = render(ColumnChart, { labels: [], series: [{ label: 'Added', color: 'red', values: [] }] })
    expect(col.container.querySelector('svg')).toBeNull()
    col.unmount()

    const line = render(LineChart, { labels: [], series: [{ label: 'Value', color: 'blue', values: [] }], format: String })
    expect(line.container.querySelector('svg')).toBeNull()
  })

  it('toggles ColumnChart bar with Space key', async () => {
    render(ColumnChart, {
      labels: ['Jan', 'Feb'],
      titles: ['January', 'February'],
      series: [{ label: 'Added', color: 'red', values: [2, 5] }],
    })
    const jan = screen.getByRole('button', { name: 'January' })
    expect(jan.getAttribute('aria-pressed')).toBe('false')
    await fireEvent.keyDown(jan, { key: ' ' })
    expect(jan.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('January')).toBeTruthy()
  })

  it('supports Left/Right keyboard navigation in LineChart', async () => {
    render(LineChart, {
      labels: ['Jan', 'Feb', 'Mar'],
      titles: ['January', 'February', 'March'],
      series: [{ label: 'Value', color: 'blue', values: [10, 20, 30] }],
      format: (n) => `€${n}`,
    })
    const slider = screen.getByRole('slider', { name: 'Value' })
    expect(slider.getAttribute('aria-valuenow')).toBe('2')
    await fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider.getAttribute('aria-valuenow')).toBe('1')
    expect(screen.getByText('February')).toBeTruthy()
    await fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(slider.getAttribute('aria-valuenow')).toBe('2')
    expect(screen.getByText('March')).toBeTruthy()
  })
})

describe('Journal, Stars, and StorageOverview', () => {
  it('labels Journal search input and distinguishes empty vs no-match', async () => {
    render(Journal, { onopen: () => {} })
    const input = screen.getByRole('searchbox', { name: 'Search the journal…' })
    expect(screen.getByText('Nothing in the journal yet.')).toBeTruthy()

    const wine = makeWine({ id: 'w1', name: 'Margaux' })
    store.wines = [wine]
    store.movements = [makeMovement({ wineId: 'w1', cellarId: 'home' })]
    await fireEvent.input(input, { target: { value: 'zzzz-no-match' } })
    expect(screen.getByText('No wines match the filters.')).toBeTruthy()
  })

  it('exposes accessible label on Stars', () => {
    render(Stars, { value: 4.5 })
    const el = screen.getByRole('img', { name: '4.5 / 5' })
    expect(el.textContent).toBe('★★★★½')
  })

  it('toggles StorageCard inside StorageOverview and shows advice', async () => {
    store.cellars = [{ id: 'home', name: 'Home', position: 0, storage: { temperature: 'warm' } }]
    render(StorageOverview, {})
    expect(screen.getByText(/Move the bottles somewhere cooler/)).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: 'Edit checklist' }))
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByRole('button', { name: 'Edit checklist' })).toBeTruthy()
  })
})

describe('Sheet and Settings', () => {
  it('renders Sheet with aria-modal and non-button presentation backdrop', async () => {
    const onclose = vi.fn()
    const wine = makeWine({ id: 'w1', name: 'Margaux' })
    const { container } = render(BottleSheet, {
      title: 'Wall · A1',
      wine,
      onopen: () => {},
      ondrink: () => {},
      onmove: () => {},
      oncopy: () => {},
      onunplace: () => {},
      onclose,
    })
    const dialog = screen.getByRole('dialog', { name: 'Wall · A1' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const backdrop = container.querySelector('.backdrop')!
    expect(backdrop.tagName).toBe('DIV')
    expect(backdrop.getAttribute('role')).toBe('presentation')
    await fireEvent.click(backdrop)
    expect(onclose).toHaveBeenCalledTimes(1)
  })

  it('shows error alert when importing an invalid backup in Settings', async () => {
    const { container } = render(Settings, {})
    const exportBtn = screen.getByRole('button', { name: 'Export backup' })
    expect(exportBtn.classList.contains('tonal')).toBe(true)

    const input = container.querySelector('input[type="file"][accept*=".json"]') as HTMLInputElement
    const badFile = new File(['not-json'], 'bad.json', { type: 'application/json' })
    Object.defineProperty(badFile, 'text', { value: () => Promise.resolve('not-json') })
    await fireEvent.change(input, { target: { files: [badFile] } })
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Not a valid Cave Man backup file.')
  })

  it('shows save failure instead of invalid-file error when backup restore write fails', async () => {
    vi.mocked(db.replaceAll).mockRejectedValueOnce(new DOMException('quota', 'QuotaExceededError'))
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
    const { container } = render(Settings, {})
    const validJson = JSON.stringify({
      app: 'wine-track',
      version: 3,
      exportedAt: '2026-12-09T00:00:00.000Z',
      wines: [],
      tastings: [],
      cellars: [{ id: 'home', name: 'Home', position: 0, storage: {} }],
      movements: [],
      racks: [],
      placements: [],
      photos: [],
    })
    const input = container.querySelector('input[type="file"][accept*=".json"]') as HTMLInputElement
    const file = new File([validJson], 'backup.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(validJson) })
    await fireEvent.change(input, { target: { files: [file] } })

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The changes could not be saved. Try again.')
    expect(alert.textContent).not.toContain('Not a valid Cave Man backup file.')
    confirmSpy.mockRestore()
  })
})
