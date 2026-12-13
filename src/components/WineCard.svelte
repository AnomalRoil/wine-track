<script lang="ts">
  import { phaseOf } from '../lib/aging'
  import { thisYear } from '../lib/date'
  import { t } from '../lib/i18n.svelte'
  import { usePhotoUrl } from '../lib/photoUrl.svelte'
  import type { Wine } from '../lib/types'
  import BottleGlyph from './BottleGlyph.svelte'
  import Icon from './Icon.svelte'
  import PhaseBadge from './PhaseBadge.svelte'
  import Stars from './Stars.svelte'

  let {
    wine,
    rating,
    bottles,
    tastedOnly = false,
    onopen,
  }: { wine: Wine; rating: number | null; bottles: number; tastedOnly?: boolean; onopen: (wine: Wine) => void } = $props()

  const photo = usePhotoUrl(() => wine.photoIds[0], { thumb: true })
  const phase = $derived(phaseOf(wine, thisYear()))
  const sub = $derived([wine.name ? wine.producer : '', wine.vintage].filter(Boolean).join(' · '))
</script>

<button class="group-item wine" onclick={() => onopen(wine)}>
  <span class="thumb wine-{wine.color}">
    {#if photo.url}
      <img src={photo.url} alt="" />
    {:else}
      <BottleGlyph color={wine.color} />
    {/if}
  </span>
  <span class="info">
    <span class="name">{wine.name || wine.producer}</span>
    {#if sub}<span class="sub">{sub}</span>{/if}
    {#if phase || rating !== null || wine.wished || wine.designation.trim()}
      <span class="meta">
        {#if wine.designation.trim()}<span class="designation">{wine.designation}</span>{/if}
        {#if phase}<PhaseBadge {phase} />{/if}
        {#if rating !== null}<Stars value={rating} />{/if}
        {#if wine.wished}<span class="wish"><Icon name="heart" size={16} filled label={t('stock.wished')} /></span>{/if}
      </span>
    {/if}
  </span>
  {#if bottles > 0}
    <span class="count" title={t('list.bottles', { n: bottles })}>{bottles}</span>
  {:else if tastedOnly}
    <span class="count" title={t('list.tastedOnly')}><Icon name="wine" size={20} label={t('list.tastedOnly')} /></span>
  {/if}
</button>

<style>
  .wine {
    gap: 14px;
    padding: 12px 16px 12px 12px;
  }

  .thumb {
    width: 56px;
    height: 56px;
    border-radius: var(--shape-m);
    overflow: hidden;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--tint);
  }

  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .info {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .name {
    font-weight: 650;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: 0.875rem;
    color: var(--on-surface-variant);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.5rem;
    margin-top: 3px;
    font-size: 0.8rem;
  }

  .designation {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: 11px;
    border: 1px solid var(--outline-variant);
    color: var(--on-surface-variant);
    font-size: 0.75rem;
    font-weight: 650;
    white-space: nowrap;
  }

  .wish {
    display: flex;
    color: var(--primary);
  }

  .count {
    min-width: 36px;
    height: 36px;
    padding: 0 6px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 18px;
    background: var(--surface-container);
    color: var(--on-primary-container);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-color-scheme: dark) {
    .count {
      background: var(--surface-container-highest);
    }
  }
</style>
