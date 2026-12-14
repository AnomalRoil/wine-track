<script lang="ts">
  import { PHASES, type Phase } from '../lib/aging'
  import {
    DRINK_NOW,
    emptyFilter,
    isFilterActive,
    shownNames,
    shownRegions,
    SORT_KEYS,
    type FilterOptions,
    type RegionEntry,
    type SortKey,
    type WineFilter,
  } from '../lib/filters'
  import { t } from '../lib/i18n.svelte'
  import { cellarName } from '../lib/labels'
  import { sortedCellars } from '../lib/store.svelte'
  import { WINE_COLORS, type WineColor } from '../lib/types'
  import Icon from './Icon.svelte'

  let {
    filter = $bindable(),
    sort = $bindable(),
    grapes,
    regions,
    tags,
    options,
  }: {
    filter: WineFilter
    sort?: SortKey
    grapes: string[]
    regions: RegionEntry[]
    tags: string[]
    /** Options to show; the others match nothing. */
    options: FilterOptions
  } = $props()

  let expanded = $state(false)

  const drinkNow = $derived(filter.phases.length === DRINK_NOW.length && DRINK_NOW.every((p) => filter.phases.includes(p)))
  const colors = $derived(WINE_COLORS.filter((c) => options.colors.has(c)))
  const phases = $derived(PHASES.filter((p) => options.phases.has(p)))
  const canDrinkNow = $derived(DRINK_NOW.some((p) => options.phases.has(p)))
  const shownGrapes = $derived(shownNames(grapes, options.grapes, filter.grape))
  const regionEntries = $derived(shownRegions(regions, options.regions, filter.region))
  const shownTags = $derived(shownNames(tags, options.tags, filter.tag))
  const allCellars = $derived(sortedCellars())
  const cellarIds = $derived.by(() => {
    const ids = allCellars.map((c) => c.id).filter((id) => options.cellars.has(id))
    // A selected cellar that was deleted still needs an entry to be turned off.
    return filter.cellarId !== null && !ids.includes(filter.cellarId) ? [...ids, filter.cellarId] : ids
  })
  const showCellars = $derived((allCellars.length > 1 && cellarIds.length > 0) || filter.cellarId !== null)
  const anyChip = $derived(options.owned || options.tasted || canDrinkNow || options.wished || colors.length > 0)
  const panelActive = $derived(
    filter.vintageMin !== null ||
      filter.vintageMax !== null ||
      filter.grape !== null ||
      filter.region !== null ||
      filter.cellarId !== null ||
      filter.tag !== null ||
      filter.minRating !== null ||
      (filter.phases.length > 0 && !drinkNow),
  )
  const anyPanelOption = $derived(
    panelActive ||
      sort !== undefined ||
      options.vintage ||
      phases.length > 0 ||
      shownGrapes.length > 0 ||
      regionEntries.length > 0 ||
      showCellars ||
      shownTags.length > 0 ||
      options.maxRating > 0,
  )

  function toggleColor(color: WineColor) {
    filter.colors = filter.colors.includes(color)
      ? filter.colors.filter((c) => c !== color)
      : [...filter.colors, color]
  }

  function togglePhase(phase: Phase) {
    filter.phases = filter.phases.includes(phase)
      ? filter.phases.filter((p) => p !== phase)
      : [...filter.phases, phase]
  }

  // A tasted-only wine has no bottle, so the two chips together would always match nothing.
  function toggleOwned() {
    filter.ownedOnly = !filter.ownedOnly
    if (filter.ownedOnly) filter.tastedOnly = false
  }

  function toggleTasted() {
    filter.tastedOnly = !filter.tastedOnly
    if (filter.tastedOnly) filter.ownedOnly = false
  }

  function sortLabel(key: SortKey): string {
    return key === 'urgency' ? t('aging.sort') : t(`sort.${key}`)
  }
</script>

<div class="search" class:bare={!anyPanelOption}>
  <Icon name="search" size={22} />
  <input type="search" placeholder={t('list.search')} aria-label={t('list.search')} bind:value={filter.search} />
  {#if anyPanelOption}
    <button
      class="icon filter-toggle"
      class:on={expanded || panelActive}
      aria-label={t('list.filters')}
      aria-expanded={expanded}
      onclick={() => (expanded = !expanded)}
    >
      <Icon name="filter" size={22} />
      {#if !expanded && panelActive}
        <span class="dot" aria-hidden="true"></span>
      {/if}
    </button>
  {/if}
</div>

{#if anyChip}
  <div class="chips">
    {#if options.owned}
      <button class="chip" class:active={filter.ownedOnly} aria-pressed={filter.ownedOnly} onclick={toggleOwned}>
        {t('list.owned')}
      </button>
    {/if}
    {#if options.tasted}
      <button class="chip" class:active={filter.tastedOnly} aria-pressed={filter.tastedOnly} onclick={toggleTasted}>
        {t('list.tastedOnly')}
      </button>
    {/if}
    {#if canDrinkNow}
      <button class="chip" class:active={drinkNow} aria-pressed={drinkNow} onclick={() => (filter.phases = drinkNow ? [] : [...DRINK_NOW])}>
        {t('list.drinkNow')}
      </button>
    {/if}
    {#if options.wished}
      <button class="chip" class:active={filter.wishedOnly} aria-pressed={filter.wishedOnly} onclick={() => (filter.wishedOnly = !filter.wishedOnly)}>
        {t('list.wished')}
      </button>
    {/if}
    {#each colors as color (color)}
      <button class="chip" class:active={filter.colors.includes(color)} aria-pressed={filter.colors.includes(color)} onclick={() => toggleColor(color)}>
        {t(`color.${color}`)}
      </button>
    {/each}
  </div>
{/if}

{#if expanded && anyPanelOption}
  <div class="card panel">
    {#if sort !== undefined}
      <label for="sort">{t('list.sort')}</label>
      <select id="sort" bind:value={sort}>
        {#each SORT_KEYS as key (key)}
          <option value={key}>{sortLabel(key)}</option>
        {/each}
      </select>
    {/if}
    {#if options.vintage}
      <div class="row">
        <div class="grow">
          <label for="vmin">{t('list.vintageMin')}</label>
          <input id="vmin" type="number" inputmode="numeric" bind:value={filter.vintageMin} />
        </div>
        <div class="grow">
          <label for="vmax">{t('list.vintageMax')}</label>
          <input id="vmax" type="number" inputmode="numeric" bind:value={filter.vintageMax} />
        </div>
      </div>
    {/if}
    {#if phases.length > 0}
      <span class="label" id="phase-chips-label">{t('aging.filter')}</span>
      <div class="chips wrap" role="group" aria-labelledby="phase-chips-label">
        {#each phases as phase (phase)}
          <button class="chip" class:active={filter.phases.includes(phase)} aria-pressed={filter.phases.includes(phase)} onclick={() => togglePhase(phase)}>
            {t(`aging.phase.${phase}`)}
          </button>
        {/each}
      </div>
    {/if}
    {#if shownGrapes.length > 0}
      <label for="grape">{t('list.grape')}</label>
      <select id="grape" bind:value={filter.grape}>
        <option value={null}>{t('list.anyGrape')}</option>
        {#each shownGrapes as grape (grape)}
          <option value={grape}>{grape}</option>
        {/each}
      </select>
    {/if}
    {#if regionEntries.length > 0}
      <label for="region">{t('list.region')}</label>
      <select id="region" bind:value={filter.region}>
        <option value={null}>{t('list.anyRegion')}</option>
        {#each regionEntries as region (region.name)}
          <option value={region.name}>{region.name}</option>
          {#each region.appellations as appellation (appellation)}
            <option value={appellation}>{'\u2003' + appellation}</option>
          {/each}
        {/each}
      </select>
    {/if}
    {#if showCellars}
      <label for="cellar">{t('list.cellar')}</label>
      <select id="cellar" bind:value={filter.cellarId}>
        <option value={null}>{t('list.anyCellar')}</option>
        {#each cellarIds as id (id)}
          <option value={id}>{cellarName(id)}</option>
        {/each}
      </select>
    {/if}
    {#if shownTags.length > 0}
      <label for="tag">{t('list.tag')}</label>
      <select id="tag" bind:value={filter.tag}>
        <option value={null}>{t('list.anyTag')}</option>
        {#each shownTags as tag (tag)}
          <option value={tag}>{tag}</option>
        {/each}
      </select>
    {/if}
    {#if options.maxRating > 0}
      <label for="minrating">{t('list.minRating')}: {filter.minRating ?? '—'}</label>
      <input
        id="minrating"
        type="range"
        min="0"
        max={options.maxRating}
        step="0.5"
        value={filter.minRating ?? 0}
        aria-valuetext={filter.minRating !== null ? String(filter.minRating) : '—'}
        oninput={(e) => {
          const v = Number(e.currentTarget.value)
          filter.minRating = v > 0 ? v : null
        }}
      />
    {/if}
    {#if isFilterActive(filter)}
      <button class="link" onclick={() => (filter = emptyFilter())}>{t('list.clear')}</button>
    {/if}
  </div>
{/if}

<style>
  .search {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 56px;
    padding: 0 4px 0 18px;
    border-radius: 28px;
    background: var(--surface-container-high);
    color: var(--on-surface-variant);
  }

  .search.bare {
    padding-right: 18px;
  }

  .search input {
    flex: 1;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: none;
    outline: none;
    background: transparent;
    font-size: 1rem;
  }

  .search:has(input:focus-visible) {
    outline: 2px solid var(--primary);
  }

  .search .on {
    background: var(--secondary-container);
    color: var(--on-secondary-container);
  }

  .filter-toggle {
    position: relative;
  }

  .dot {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--primary);
  }

  .label {
    display: block;
    margin: 0.9rem 0.25rem 0.3rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--on-surface-variant);
  }

  .chips {
    margin: 0.5rem 0;
  }

  .panel {
    margin-bottom: 0.75rem;
  }

  .grow {
    flex: 1;
  }

  .wrap {
    flex-wrap: wrap;
  }

  input[type='range'] {
    width: 100%;
  }
</style>
