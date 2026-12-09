<!-- @component Reusable bottle quantity, unit price, purchase place, and cellar fields. -->
<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { cellarName } from '../lib/labels'
  import type { Cellar } from '../lib/types'
  import PriceInput from './PriceInput.svelte'

  let {
    quantity = $bindable(),
    unitPrice = $bindable<number | null>(null),
    place = $bindable(''),
    cellarId = $bindable(''),
    prefix = '',
    min = 1,
    required = false,
    showPurchase = true,
    showCellar = false,
    cellars = [],
  }: {
    quantity: number
    unitPrice?: number | null
    place?: string
    cellarId?: string
    /** Prefix for input IDs (e.g. "mv-" -> "mv-qty", "" -> "qty"). */
    prefix?: string
    min?: number
    required?: boolean
    showPurchase?: boolean
    showCellar?: boolean
    cellars?: Cellar[]
  } = $props()
</script>

<div class="row">
  <div class="grow">
    <label for="{prefix}qty">{t('stock.quantity')}</label>
    <input id="{prefix}qty" type="number" inputmode="numeric" {min} step="1" {required} bind:value={quantity} />
  </div>
  {#if showPurchase}
    <div class="grow">
      <label for="{prefix}price">{t('stock.unitPrice')}</label>
      <PriceInput id="{prefix}price" bind:value={unitPrice} />
    </div>
  {/if}
</div>

{#if showPurchase}
  <label for="{prefix}place">{t('stock.place')}</label>
  <input id="{prefix}place" type="text" bind:value={place} />
{/if}

{#if showCellar}
  <label for="{prefix}cellar">{t('stock.cellar')}</label>
  <select id="{prefix}cellar" bind:value={cellarId}>
    {#each cellars as c (c.id)}<option value={c.id}>{cellarName(c.id)}</option>{/each}
  </select>
{/if}
