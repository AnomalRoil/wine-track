<script module lang="ts">
  /** The cellar shown last, kept while the tab is closed. */
  let lastCellarId: string | null = null
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { thisYear } from '../lib/due'
  import { distinctGrapes, distinctTags, emptyFilter, filterWines, isFilterActive, regionTree } from '../lib/filters'
  import { t } from '../lib/i18n.svelte'
  import { cellarName, placementLabel, wineLabel } from '../lib/labels'
  import { pushEntry, skipStale } from '../lib/navigation'
  import { fits, matchesPerLayer, place, racksOf, slotId, unplaced, type Slot } from '../lib/racks'
  import { byRecency } from '../lib/recent'
  import { recent } from '../lib/recent.svelte'
  import { averageBuyPrices, bottlesOf } from '../lib/stock'
  import {
    copyBottle,
    currentStock,
    drink as drinkBottle,
    moveBottle,
    placeBottle,
    sortedCellars,
    store,
    swapRacks,
    unplace as unplaceBottle,
  } from '../lib/store.svelte'
  import type { Placement, Rack, Wine } from '../lib/types'
  import BottleSheet from './BottleSheet.svelte'
  import CaptureFlow from './CaptureFlow.svelte'
  import FilterBar from './FilterBar.svelte'
  import Icon from './Icon.svelte'
  import RackForm from './RackForm.svelte'
  import RackGrid from './RackGrid.svelte'
  import SlotSheet from './SlotSheet.svelte'

  /** `focus` is a wine whose slots to highlight on opening; `onoverlay` reports a sheet, rack form or capture opening or closing. */
  let {
    onopen,
    focus = null,
    onoverlay,
  }: { onopen: (wine: Wine) => void; focus?: string | null; onoverlay?: (open: boolean) => void } = $props()

  let cellarId = $state(untrack(initialCellar))
  let filter = $state(emptyFilter())
  let focusWineId = $state(untrack(() => focus))
  let selected = $state<Slot | null>(null)
  let moving = $state<Placement | null>(null)
  /** The bottle being copied, and the empty slots chosen for its copies by slot id. */
  let copying = $state<Placement | null>(null)
  let picked = $state<Record<string, Slot>>({})
  let copySaving = $state(false)
  /** Bumped on each start and end of a copy, so a write finishing late leaves a newer copy alone. */
  let copySession = 0
  let editing = $state<{ rack: Rack | null } | null>(null)
  let capture = $state<{ slot: Slot; photo: File | null } | null>(null)
  /** Slot that just received a bottle. */
  let landed = $state<string | null>(null)
  /** Shown when a bottle action could not apply because the store changed in the meantime. */
  let stale = $state(false)
  /** Shown when the database refused a copy. */
  let failed = $state(false)
  /** Depth layer shown per rack id; missing means the front. */
  let layers = $state<Record<string, number>>({})

  const cellars = $derived(sortedCellars())
  const grapes = $derived(distinctGrapes(store.wines))
  const regions = $derived(regionTree(store.wines))
  const tags = $derived(distinctTags(store.wines))

  function initialCellar(): string {
    const ids = sortedCellars().map((c) => c.id)
    if (focus) {
      const p = store.placements.find((p) => p.wineId === focus)
      const rack = p && store.racks.find((r) => r.id === p.rackId)
      if (rack) return rack.cellarId
      const stocked = ids.find((id) => bottlesOf(currentStock(), focus!, id) > 0)
      if (stocked) return stocked
    }
    return lastCellarId && ids.includes(lastCellarId) ? lastCellarId : ids[0]
  }

  $effect(() => {
    if (!store.cellars.some((c) => c.id === cellarId)) cellarId = cellars[0].id
    lastCellarId = cellarId
  })

  // An open sheet, rack form or capture owns a history entry, so the back button closes it
  // instead of leaving the app. Entries left behind by an unmounted view are popped on return.
  const overlay = $derived(selected !== null || capture !== null || editing !== null)
  $effect(() => {
    onoverlay?.(overlay)
    return () => onoverlay?.(false)
  })
  $effect(() => {
    const state = history.state as { depth?: number; overlay?: boolean } | null
    if (overlay && !state?.overlay) pushEntry({ ...state, depth: (state?.depth ?? 0) + 1, overlay: true })
    // Arrived on the entry of an overlay this view no longer shows, e.g. after a remount.
    else if (!overlay && state?.overlay) skipStale()
  })
  $effect(() => {
    const onpop = () => {
      if (history.state?.overlay) {
        if (!overlay) skipStale()
        return
      }
      selected = null
      capture = null
      editing = null
    }
    window.addEventListener('popstate', onpop)
    return () => window.removeEventListener('popstate', onpop)
  })

  const racks = $derived(racksOf(store.racks, cellarId))
  const placements = $derived(new Map(store.placements.map((p) => [p.id, p])))

  // A bottle that left its slot meanwhile (drunk, rack deleted or resized) has nothing to move.
  $effect(() => {
    if (moving && placements.get(moving.id)?.wineId !== moving.wineId) moving = null
  })
  const wines = $derived(new Map(store.wines.map((w) => [w.id, w])))
  const copiedWine = $derived(copying ? wines.get(copying.wineId) : undefined)
  const pickedCount = $derived(Object.keys(picked).length)

  $effect(() => {
    if (copying && !copiedWine) stopCopy()
  })
  // A slot cut by a rack resize or deletion is no longer drawn, so it could not be unpicked.
  $effect(() => {
    for (const [id, slot] of Object.entries(picked)) {
      const rack = racks.find((r) => r.id === slot.rackId)
      if (!rack || !fits(rack, slot)) delete picked[id]
    }
  })
  $effect(() => {
    if (!copying) return
    const onkey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stopCopy()
    }
    window.addEventListener('keydown', onkey)
    return () => window.removeEventListener('keydown', onkey)
  })
  const waiting = $derived(unplaced(currentStock(), store.racks, store.placements, cellarId))
  const waitingTotal = $derived([...waiting.values()].reduce((a, b) => a + b, 0))
  const placeable = $derived(
    byRecency(
      [...waiting].flatMap(([id, n]) => {
        const wine = wines.get(id)
        return wine ? [{ wine, n }] : []
      }),
      store.movements,
      recent.touches,
      Date.now(),
    ),
  )

  const focusedWine = $derived(focusWineId ? wines.get(focusWineId) : undefined)
  const highlight = $derived.by(() => {
    if (focusWineId && wines.has(focusWineId)) return new Set([focusWineId])
    if (!isFilterActive(filter)) return null
    const ctx = { tastings: store.tastings, stock: currentStock(), buyPrices: averageBuyPrices(store.movements), year: thisYear() }
    return new Set(filterWines(store.wines, ctx, filter).map((w) => w.id))
  })
  const matches = $derived.by(() => {
    if (!highlight) return 0
    const rackIds = new Set(racks.map((r) => r.id))
    return store.placements.filter((p) => rackIds.has(p.rackId) && highlight.has(p.wineId)).length
  })

  // Turn each rack to a layer holding highlighted bottles when the shown one holds none.
  $effect(() => {
    if (!highlight) return
    for (const rack of racks) {
      if (rack.depth < 2) continue
      const counts = matchesPerLayer(rack, store.placements, highlight)
      const shown = untrack(() => layerOf(rack))
      if (counts[shown] > 0) continue
      const other = counts.findIndex((n) => n > 0)
      if (other >= 0) layers[rack.id] = other
    }
  })

  function layerOf(rack: Rack): number {
    const l = layers[rack.id] ?? 0
    return l < rack.depth ? l : 0
  }

  const selectedPlacement = $derived(selected ? placements.get(slotId(selected)) : undefined)
  const selectedWine = $derived(selectedPlacement ? wines.get(selectedPlacement.wineId) : undefined)

  function title(slot: Slot): string {
    return placementLabel(place(slot, ''))
  }

  async function showLanded(slot: Slot) {
    layers[slot.rackId] = slot.layer
    landed = slotId(slot)
    await tick()
    document.querySelector(`[data-slot="${landed}"]`)?.scrollIntoView({ block: 'center' })
  }

  function onslot(slot: Slot) {
    landed = null
    stale = false
    failed = false
    if (moving) moveTo(slot)
    else if (copying) toggle(slot)
    else selected = slot
  }

  async function moveTo(slot: Slot) {
    const from = moving!
    moving = null
    if (slotId(slot) === from.id) return
    if (await moveBottle(from, slot)) await showLanded(slot)
    else stale = true
  }

  async function placeIn(slot: Slot, wine: Wine) {
    stale = false
    if (await placeBottle(slot, wine.id)) await showLanded(slot)
    else stale = true
  }

  function pick(wine: Wine) {
    const slot = selected!
    selected = null
    return placeIn(slot, wine)
  }

  function startNew(photo: File | null) {
    capture = { slot: selected!, photo }
    selected = null
  }

  function captured(wine: Wine) {
    const slot = capture!.slot
    capture = null
    return placeIn(slot, wine)
  }

  async function drink() {
    const p = selectedPlacement!
    if (!confirm(t('rack.drinkConfirm', { name: wineLabel(selectedWine!) }))) return
    selected = null
    stale = false
    if (!(await drinkBottle(p))) stale = true
  }

  async function unplace() {
    const p = selectedPlacement!
    selected = null
    stale = false
    if (!(await unplaceBottle(p))) stale = true
  }

  function startMove() {
    moving = selectedPlacement!
    selected = null
  }

  function startCopy() {
    copying = selectedPlacement!
    selected = null
    copySession++
  }

  function stopCopy() {
    copying = null
    picked = {}
    copySaving = false
    copySession++
  }

  // A chosen slot filled meanwhile can still be dropped, so a refused copy can be retried.
  function toggle(slot: Slot) {
    const id = slotId(slot)
    if (picked[id]) delete picked[id]
    else if (!placements.has(id)) picked[id] = slot
  }

  async function confirmCopy() {
    const session = copySession
    copySaving = true
    stale = false
    failed = false
    let ok = false
    try {
      ok = await copyBottle(copying!.wineId, Object.values($state.snapshot(picked)))
    } catch {
      // Reported even after Cancel, so nobody believes the bottles were added.
      failed = true
    }
    if (session !== copySession) return
    copySaving = false
    if (ok) stopCopy()
    else if (!failed) stale = true
  }

  async function moveUp(i: number) {
    await swapRacks(racks[i - 1].id, racks[i].id)
  }

  function selectCellar(id: string) {
    cellarId = id
    stale = false
    failed = false
    stopCopy()
  }
</script>

{#if capture}
  <p class="muted target"><Icon name="pin" size={18} />{t('rack.newFor', { slot: title(capture.slot) })}</p>
  <CaptureFlow photo={capture.photo} intoCellar={cellarId} onsaved={captured} oncancel={() => (capture = null)} />
{:else if editing}
  <RackForm rack={editing.rack} {cellarId} ondone={() => (editing = null)} />
{:else}
  {#if cellars.length > 1}
    <div class="chips">
      {#each cellars as c (c.id)}
        <button class="chip" class:active={c.id === cellarId} aria-pressed={c.id === cellarId} onclick={() => selectCellar(c.id)}>{cellarName(c.id)}</button>
      {/each}
    </div>
  {:else}
    <h1>{cellarName(cellarId)}</h1>
  {/if}

  {#if racks.length === 0}
    <p class="muted">{t('rack.none')}</p>
  {:else}
    <p class="muted status">{waitingTotal > 0 ? t('rack.unplaced', { n: waitingTotal }) : t('rack.allPlaced')}</p>
    {#if focusedWine}
      <button class="chip input" onclick={() => (focusWineId = null)}>
        {t('rack.showing', { name: wineLabel(focusedWine) })}<Icon name="close" size={18} />
      </button>
    {:else}
      <FilterBar bind:filter {grapes} {regions} {tags} />
    {/if}
    {#if highlight}<p class="muted status">{t('rack.matches', { n: matches })}</p>{/if}
  {/if}

  {#if stale}
    <p class="error status" role="alert">{t('form.stale')}</p>
  {:else if failed}
    <p class="error status" role="alert">{t('form.saveFailed')}</p>
  {/if}

  {#if moving}
    <div class="card hint row">
      <span class="grow">{t('rack.moveHint', { name: placementLabel(moving) })}</span>
      <button onclick={() => (moving = null)}>{t('rack.cancel')}</button>
    </div>
  {/if}

  {#if copying && copiedWine}
    <div class="card hint">
      <p>{t('rack.copyHint', { name: wineLabel(copiedWine) })}</p>
      <div class="row">
        <span class="grow">{t('rack.copyCount', { n: pickedCount })}</span>
        <button class="tonal" onclick={stopCopy}>{t('rack.cancel')}</button>
        <button class="primary" disabled={pickedCount === 0 || copySaving} onclick={confirmCopy}>
          {t('rack.copyConfirm', { n: pickedCount })}
        </button>
      </div>
    </div>
  {/if}

  {#each racks as rack, i (rack.id)}
    <RackGrid
      {rack}
      {placements}
      {wines}
      {highlight}
      selected={landed ?? (moving ?? copying)?.id ?? (selected && slotId(selected))}
      picked={copiedWine ? { ids: new Set(Object.keys(picked)), color: copiedWine.color } : null}
      layer={layerOf(rack)}
      onlayer={(l) => (layers[rack.id] = l)}
      {onslot}
      onedit={() => (editing = { rack })}
      onup={i > 0 ? () => moveUp(i) : null}
    />
  {/each}

  <button class="tonal add" onclick={() => (editing = { rack: null })}><Icon name="plus" size={20} />{t('rack.add')}</button>
{/if}

{#if selected && !capture}
  {#if selectedWine}
    <BottleSheet
      title={title(selected)}
      wine={selectedWine}
      {onopen}
      ondrink={drink}
      onmove={startMove}
      oncopy={startCopy}
      onunplace={unplace}
      onclose={() => (selected = null)}
    />
  {:else}
    <SlotSheet title={title(selected)} {placeable} onnew={startNew} onpick={pick} onclose={() => (selected = null)} />
  {/if}
{/if}

<style>
  .status {
    margin: 0.25rem 0.25rem 0.5rem;
  }

  .chips {
    margin-top: 0.5rem;
  }

  .target {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    margin: 0.25rem 0 0;
  }

  .hint {
    position: sticky;
    top: 0.5rem;
    z-index: 5;
    margin-top: 0.5rem;
    background: var(--secondary-container);
    color: var(--on-secondary-container);
  }

  .hint p {
    margin: 0 0 0.5rem;
  }

  .grow {
    flex: 1;
  }

  .add {
    width: 100%;
    margin-top: 0.75rem;
  }
</style>
