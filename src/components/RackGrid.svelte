<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { rackName, slotLabel, wineLabel } from '../lib/labels'
  import { matchesPerLayer, rowOffset, slotId, type Slot } from '../lib/racks'
  import type { Placement, Rack, Wine, WineColor } from '../lib/types'
  import Icon from './Icon.svelte'
  import SlotBottle from './SlotBottle.svelte'

  let {
    rack,
    placements,
    wines,
    highlight,
    selected,
    picked = null,
    layer,
    onlayer,
    onslot,
    onedit,
    onup,
  }: {
    rack: Rack
    /** By slot id. */
    placements: Map<string, Placement>
    wines: Map<string, Wine>
    /** Wines to bring forward, or null to show every bottle alike. */
    highlight: Set<string> | null
    /** Slot id drawn as selected. */
    selected: string | null
    /** Slot ids chosen to receive a bottle of `color`, drawn as toggled on; null outside a selection. */
    picked?: { ids: Set<string>; color: WineColor } | null
    /** Depth layer shown, 0 for the front. */
    layer: number
    onlayer: (layer: number) => void
    onslot: (slot: Slot) => void
    onedit: () => void
    onup: (() => void) | null
  } = $props()

  // Row 0 comes first in the DOM, so focus order matches slot order; the grid draws it at the bottom.
  const rows = $derived(Array.from({ length: rack.rows }, (_, i) => i))
  const columns = $derived(Array.from({ length: rack.columns }, (_, i) => i))
  const rackPlacements = $derived.by(() => {
    const list: Placement[] = []
    for (const p of placements.values()) if (p.rackId === rack.id) list.push(p)
    return list
  })
  const filled = $derived(rackPlacements.length)
  const layerMatches = $derived(highlight ? matchesPerLayer(rack, rackPlacements, highlight) : null)

  function cell(row: number, column: number) {
    const slot = { rackId: rack.id, layer, row, column }
    const id = slotId(slot)
    const placement = placements.get(id)
    const wine = placement ? wines.get(placement.wineId) : undefined
    return { slot, id, wine, picked: picked?.ids.has(id) ?? false }
  }
</script>

<section class="card rack">
  <header class="row">
    <h2>{rackName(rack)}</h2>
    <span class="muted">{t('rack.size', { columns: rack.columns, rows: rack.rows })} · {t('cellar.bottles', { n: filled })}</span>
    <div class="spacer"></div>
    {#if onup}<button class="icon" aria-label={t('rack.up')} onclick={onup}><Icon name="up" size={20} /></button>{/if}
    <button class="icon" aria-label={t('rack.edit')} onclick={onedit}><Icon name="edit" size={20} /></button>
  </header>

  {#if rack.depth > 1}
    <div class="chips">
      {#each [0, 1] as l (l)}
        <button class="chip" class:active={layer === l} aria-pressed={layer === l} onclick={() => onlayer(l)}>
          {l === 0 ? t('rack.front') : t('rack.back')}{#if layerMatches?.[l]}<span class="badge">{layerMatches[l]}</span>{/if}
        </button>
      {/each}
    </div>
  {/if}

  <div class="scroll">
    <div class="grid {rack.layout}" style:--columns={rack.columns}>
      <div class="line numbers">
        <span class="axis"></span>
        {#each columns as column (column)}<span class="axis col">{column + 1}</span>{/each}
      </div>
      {#each rows as row (row)}
        <div class="line {rowOffset(rack.layout, row) ?? ''}">
          <span class="axis">{String.fromCharCode(65 + row)}</span>
          {#each columns as column (column)}
            {@const c = cell(row, column)}
            <button
              class="slot"
              class:selected={selected === c.id}
              class:picked={c.picked}
              aria-pressed={picked ? c.picked : undefined}
              class:match={highlight !== null && c.wine !== undefined && highlight.has(c.wine.id)}
              class:dim={highlight !== null && !c.picked && !(c.wine && highlight.has(c.wine.id))}
              data-slot={c.id}
              aria-label={c.wine ? `${slotLabel(c.slot)}: ${wineLabel(c.wine)}` : t('rack.emptySlot', { slot: slotLabel(c.slot) })}
              onclick={() => onslot(c.slot)}
            >
              <SlotBottle color={c.wine?.color ?? (c.picked ? picked!.color : null)} layout={rack.layout} />
            </button>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</section>

<style>
  .rack {
    margin-top: 0.75rem;
    padding: 0.5rem 0.75rem 0.9rem;
  }

  header h2 {
    margin: 0;
    font-size: 1.1rem;
    margin-left: 0.25rem;
  }

  .spacer {
    flex: 1;
  }

  header .icon {
    width: 40px;
    height: 40px;
  }

  .scroll {
    overflow-x: auto;
    margin-top: 0.4rem;
  }

  /* Slots shrink with the screen down to a tappable minimum, then the rack scrolls sideways. */
  .grid {
    --slot: max(30px, min(44px, calc((100vw - 4.5rem) / (var(--columns) + 1))));
    display: flex;
    flex-direction: column-reverse;
    gap: 2px;
    width: max-content;
    margin: 0 auto;
    padding: 4px;
    border-radius: var(--shape-m);
    background: var(--surface-container-high);
  }

  .line {
    display: flex;
    gap: 2px;
    align-items: center;
  }

  /* Every line pads half a slot on one side, so odd rows sit half a slot off the bottom row and the numbers line up under it. */
  .grid.diamond-right .line:not(.right),
  .grid.diamond-left .line.left {
    padding-right: calc(var(--slot) / 2);
  }

  .grid.diamond-right .line.right,
  .grid.diamond-left .line:not(.left) {
    padding-left: calc(var(--slot) / 2);
  }

  .axis {
    width: 1.1rem;
    flex-shrink: 0;
    font-size: 0.7rem;
    color: var(--on-surface-variant);
    text-align: center;
  }

  .axis.col {
    width: var(--slot);
  }

  .slot {
    width: var(--slot);
    height: var(--slot);
    padding: 3px;
    border: 1px solid transparent;
    border-radius: var(--shape-xs);
    background: var(--surface-container-lowest);
    display: flex;
    transition: opacity 0.15s;
  }

  .grid.standing .slot {
    height: calc(var(--slot) * 1.8);
    padding: 3px 0;
  }

  .slot.selected {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary);
  }

  .slot.picked {
    border: 2px dashed var(--primary);
    background: var(--primary-container);
  }

  .slot.match {
    border-color: var(--tertiary);
    box-shadow: 0 0 0 2px var(--tertiary);
  }

  .badge {
    margin-left: 0.35rem;
    padding: 0 0.35rem;
    border-radius: 999px;
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
    font-size: 0.75rem;
  }

  .slot.dim {
    opacity: 0.3;
  }
</style>
