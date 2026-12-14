<!-- @component Wine header card with its cover photo (or bottle-end glyph), titles, and metadata chips. -->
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
  import { shownProducer, sizeLabel, wineLabel } from '../lib/labels'
  import { placeLine } from '../lib/place'
  import { settings } from '../lib/settings.svelte'
  import type { Wine } from '../lib/types'

  let {
    wine,
    photoUrl,
    onopen,
  }: {
    wine: Wine
    photoUrl: string | null
    /** Opens the wine's photos; the glyph opens them too while the cover is not shown, e.g. when it failed to load. */
    onopen?: () => void
  } = $props()

  const shares = $derived(effectiveShares(wine.grapes, wine.grapeShares))
</script>

{#snippet glyph()}
  <svg class="cookie wine-{wine.color}" width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
    <path d={COOKIE} fill="var(--tint)" />
    <circle cx="66" cy="66" r="33" fill="var(--ring)" />
    <circle cx="66" cy="66" r="21" fill="var(--glass)" />
    <circle cx="66" cy="66" r="10" fill="var(--punt)" />
  </svg>
{/snippet}

<section class="hero">
  {#if photoUrl}
    <button type="button" class="photo" style:--cookie="path('{COOKIE}')" aria-label={t('photos.open', { n: 1 })} onclick={onopen}>
      <img src={photoUrl} alt={wineLabel(wine)} />
    </button>
  {:else if onopen}
    <button type="button" class="glyph" aria-label={t('photos.open', { n: 1 })} onclick={onopen}>{@render glyph()}</button>
  {:else}
    {@render glyph()}
  {/if}
  <div class="titles">
    {#if shownProducer(wine)}<span class="producer">{wine.producer}</span>{/if}
    <h1>{wine.name || wine.producer}</h1>
    {#if wine.vintage || placeLine(wine)}
      <span class="where">{[wine.vintage, placeLine(wine)].filter(Boolean).join(' · ')}</span>
    {/if}
    {#if wine.site.trim()}<span class="where">{wine.site}</span>{/if}
  </div>
  <div class="tags">
    <span class="chip">{t(`color.${wine.color}`)}</span>
    {#if wine.designation.trim()}<span class="chip">{wine.designation}</span>{/if}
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

  .photo,
  .glyph {
    display: block;
    width: 132px;
    height: 132px;
    min-height: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    background: none;
  }

  .photo img {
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
