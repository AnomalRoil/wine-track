<!-- @component Wine header card with photo (or bottle-end glyph), titles, and metadata chips. -->
<script module lang="ts">
  /** A 9-lobed "cookie" outline filling a 132 px square. */
  const COOKIE = (() => {
    const points = []
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2
      const r = 59.4 + 4.4 * Math.cos(9 * a)
      points.push(`${(66 + r * Math.cos(a)).toFixed(1)},${(66 + r * Math.sin(a)).toFixed(1)}`)
    }
    return `M${points.join('L')}Z`
  })()
</script>

<script lang="ts">
  import { effectiveShares, shareLabel } from '../lib/grapes'
  import { t } from '../lib/i18n.svelte'
  import { sizeLabel, wineLabel } from '../lib/labels'
  import { placeLine } from '../lib/place'
  import { settings } from '../lib/settings.svelte'
  import type { Wine } from '../lib/types'

  let { wine, photoUrl }: { wine: Wine; photoUrl: string | null } = $props()

  let fullscreen = $state(false)
  const shares = $derived(effectiveShares(wine.grapes, wine.grapeShares))
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (fullscreen = false)} />

<section class="hero">
  {#if photoUrl}
    <button
      type="button"
      class="photo"
      class:fullscreen
      style:--cookie="path('{COOKIE}')"
      aria-label={fullscreen ? t('rack.close') : undefined}
      onclick={() => (fullscreen = !fullscreen)}
    >
      <img src={photoUrl} alt={wineLabel(wine)} />
    </button>
  {:else}
    <svg class="cookie wine-{wine.color}" width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
      <path d={COOKIE} fill="var(--tint)" />
      <circle cx="66" cy="66" r="33" fill="var(--ring)" />
      <circle cx="66" cy="66" r="21" fill="var(--glass)" />
      <circle cx="66" cy="66" r="10" fill="var(--punt)" />
    </svg>
  {/if}
  <div class="titles">
    {#if wine.name && wine.producer && wine.producer !== wine.name}<span class="producer">{wine.producer}</span>{/if}
    <h1>{wine.name || wine.producer}</h1>
    {#if wine.vintage || placeLine(wine)}
      <span class="where">{[wine.vintage, placeLine(wine)].filter(Boolean).join(' · ')}</span>
    {/if}
  </div>
  <div class="tags">
    <span class="chip">{t(`color.${wine.color}`)}</span>
    {#each wine.grapes as grape (grape)}
      <span class="chip">{grape}{#if Object.hasOwn(shares, grape)}<span class="share">{shareLabel(shares[grape], settings.locale)}</span>{/if}</span>
    {/each}
    <span class="chip">{sizeLabel(wine.sizeCl)}</span>
    {#if wine.lwin}<span class="chip">{t('lwin.code', { code: wine.lwin })}</span>{/if}
    {#each wine.tags as tag (tag)}<span class="chip">#{tag}</span>{/each}
  </div>
</section>

<style>
  .share {
    margin-left: 0.3rem;
    font-weight: 400;
    opacity: 0.8;
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 24px 20px;
    border-radius: 32px;
    background: var(--primary-container);
    color: var(--on-primary-container);
    text-align: center;
  }

  .photo:not(.fullscreen) {
    display: block;
    width: 132px;
    height: 132px;
    min-height: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    background: none;
  }

  .photo:not(.fullscreen) img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    clip-path: var(--cookie);
  }

  .titles {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .producer,
  .where {
    font-size: 0.9rem;
    color: var(--on-primary-container-variant);
  }

  .producer {
    font-weight: 650;
    letter-spacing: 0.02em;
  }

  h1 {
    margin: 0;
    font-size: 1.875rem;
    font-stretch: 108%;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }

  .tags {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
  }

  .tags .chip {
    border: none;
    background: var(--surface);
    color: var(--on-surface-variant);
  }
</style>
