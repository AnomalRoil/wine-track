<script lang="ts">
  import { untrack } from 'svelte'
  import { today } from '../lib/due'
  import { t } from '../lib/i18n.svelte'
  import { cellarName, placementLabel } from '../lib/labels'
  import { placementsOf, slotsFreed } from '../lib/racks'
  import { bottlesOf } from '../lib/stock'
  import { addMovements, currentStock, sortedCellars, store } from '../lib/store.svelte'
  import { REMOVAL_KINDS, type MovementKind } from '../lib/types'
  import StockFields from './StockFields.svelte'

  let {
    wineId,
    mode,
    ondone,
  }: { wineId: string; mode: 'add' | 'remove' | 'transfer'; ondone: () => void } = $props()

  const cellars = $derived(sortedCellars())
  // Removals and transfers default to the first cellar that holds this wine.
  const initialCellarId = untrack(() => {
    const list = sortedCellars()
    const stocked = list.find((c) => bottlesOf(currentStock(), wineId, c.id) > 0)
    return mode !== 'add' && stocked ? stocked.id : list[0].id
  })

  let quantity = $state(1)
  let cellarId = $state(initialCellarId)
  let toCellarId = $state(untrack(() => sortedCellars().find((c) => c.id !== initialCellarId)?.id ?? initialCellarId))
  let reason = $state<MovementKind>('consume')
  let unitPrice = $state<number | null>(null)
  let place = $state('')
  let date = $state(today())
  let note = $state('')
  let saving = $state(false)
  // Bumped when the form closes, so a write still pending then does not close the next form.
  let session = 0
  $effect(() => () => void session++)
  let stale = $state(false)

  $effect(() => {
    if (cellars.length > 0 && !cellars.some((c) => c.id === cellarId)) cellarId = cellars[0].id
    if (toCellarId === cellarId || !cellars.some((c) => c.id === toCellarId)) {
      toCellarId = cellars.find((c) => c.id !== cellarId)?.id ?? cellarId
    }
  })

  const available = $derived(bottlesOf(currentStock(), wineId, cellarId))
  const tooMany = $derived(mode !== 'add' && quantity > available)

  // Bottles leaving the cellar empty their slots; the user says which when there is a choice.
  const placed = $derived(placementsOf(store.racks, store.placements, wineId, cellarId))
  const toFree = $derived(mode === 'add' ? 0 : slotsFreed(available, quantity, placed.length))
  const asking = $derived(toFree > 0 && toFree < placed.length)
  let chosen = $state<string[]>([])

  $effect(() => {
    const ids = new Set(placed.map((p) => p.id))
    if (chosen.some((id) => !ids.has(id))) chosen = chosen.filter((id) => ids.has(id))
  })

  const valid = $derived(
    Number.isInteger(quantity) &&
      quantity > 0 &&
      !tooMany &&
      !(mode === 'transfer' && toCellarId === cellarId) &&
      (!asking || chosen.length === toFree),
  )

  function toggle(id: string) {
    chosen = chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id]
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    if (!valid || saving || store.restoring) return
    const current = session
    saving = true
    const movement = {
      id: crypto.randomUUID(),
      wineId,
      date,
      kind: mode === 'remove' ? reason : mode,
      quantity,
      cellarId,
      toCellarId: mode === 'transfer' ? toCellarId : null,
      unitPrice: mode === 'add' ? (unitPrice ?? null) : null,
      place: mode === 'add' ? place.trim() : '',
      note: note.trim(),
    }
    let saved: boolean
    try {
      saved = await addMovements([movement], asking ? chosen : [])
    } finally {
      saving = false
    }
    if (current !== session) return
    stale = !saved
    if (saved) ondone()
  }
</script>

<form class="card" onsubmit={submit}>
  <fieldset disabled={saving || store.restoring}>
    {#if mode === 'remove'}
      <span class="label">{t('stock.reason')}</span>
      <div class="chips">
        {#each REMOVAL_KINDS as kind (kind)}
          <button type="button" class="chip" class:active={reason === kind} aria-pressed={reason === kind} onclick={() => (reason = kind)}>
            {t(`movement.${kind}`)}
          </button>
        {/each}
      </div>
    {/if}

    <StockFields
      bind:quantity
      bind:unitPrice
      bind:place
      bind:cellarId
      prefix="mv-"
      min={1}
      showPurchase={mode === 'add'}
      showCellar={cellars.length > 1}
      {cellars}
    />

    {#if mode === 'transfer'}
      <label for="mv-to">{t('stock.to')}</label>
      <select id="mv-to" bind:value={toCellarId}>
        {#each cellars.filter((c) => c.id !== cellarId) as c (c.id)}
          <option value={c.id}>{cellarName(c.id)}</option>
        {/each}
      </select>
    {/if}
    {#if asking && !tooMany}
      <span class="label slots">{t('rack.whichSlots', { n: toFree })}</span>
      <div class="chips wrap">
        {#each placed as p (p.id)}
          <button
            type="button"
            class="chip"
            class:active={chosen.includes(p.id)}
            aria-pressed={chosen.includes(p.id)}
            onclick={() => toggle(p.id)}
          >
            {placementLabel(p)}
          </button>
        {/each}
      </div>
    {/if}
    {#if tooMany}
      <p class="error">{t('stock.tooMany', { n: available })}</p>
    {:else if stale}
      <p class="error">{t('form.stale')}</p>
    {/if}

    <label for="mv-date">{t('stock.date')}</label>
    <input id="mv-date" type="date" bind:value={date} required />

    <label for="mv-note">{t('stock.note')}</label>
    <input id="mv-note" type="text" bind:value={note} />

    <div class="row actions">
      <button type="button" disabled={saving} onclick={ondone}>{t('form.cancel')}</button>
      <button type="submit" class="primary grow" disabled={!valid || saving || store.restoring}>{t('stock.save')}</button>
    </div>
  </fieldset>
</form>

<style>
  .label {
    display: block;
    margin-bottom: 0.25rem;
    font-size: 0.85rem;
    color: var(--on-surface-variant);
  }

  .slots {
    margin-top: 0.7rem;
  }

  .actions {
    margin-top: 0.75rem;
  }

  .error {
    color: var(--error);
    font-size: 0.85rem;
    margin: 0.4rem 0 0;
  }
</style>
