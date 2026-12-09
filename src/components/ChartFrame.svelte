<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Series } from '../lib/chart'

  let {
    width,
    height,
    top,
    bottom,
    left,
    right = width,
    series,
    title = null,
    shown = null,
    format = String,
    swatch = 'bar',
    showSwatches = true,
    maxLabel,
    zeroLabel = null,
    tickPosition = 'left',
    svg = $bindable(),
    slider = null,
    onpointerdown,
    onpointermove,
    onkeydown,
    children,
  }: {
    width: number
    height: number
    top: number
    bottom: number
    left: number
    right?: number
    series: Series[]
    title?: string | null
    shown?: number | null
    format?: (n: number) => string
    swatch?: 'bar' | 'line'
    showSwatches?: boolean
    maxLabel: string
    zeroLabel?: string | null
    tickPosition?: 'left' | 'above'
    svg?: SVGSVGElement
    slider?: { min: number; max: number; now: number; text: string } | null
    onpointerdown?: (e: PointerEvent) => void
    onpointermove?: (e: PointerEvent) => void
    onkeydown?: (e: KeyboardEvent) => void
    children: Snippet
  } = $props()

  const ariaLabel = $derived(series.map((s) => s.label).join(', '))
</script>

{#snippet inner()}
  <line class="grid" x1={left} x2={right} y1={top} y2={top} />
  <line class="axis" x1={left} x2={right} y1={bottom} y2={bottom} />
  {#if tickPosition === 'above'}
    <text class="tick" x={left} y={top - 3}>{maxLabel}</text>
  {:else}
    <text class="tick" x={left - 4} y={top + 3} text-anchor="end">{maxLabel}</text>
    {#if zeroLabel !== null}
      <text class="tick" x={left - 4} y={bottom} text-anchor="end">{zeroLabel}</text>
    {/if}
  {/if}
  {@render children()}
{/snippet}

{#if slider}
  <svg
    bind:this={svg}
    class:pan={Boolean(onpointerdown)}
    viewBox="0 0 {width} {height}"
    role="slider"
    tabindex="0"
    aria-label={ariaLabel}
    aria-valuemin={slider.min}
    aria-valuemax={slider.max}
    aria-valuenow={slider.now}
    aria-valuetext={slider.text}
    {onpointerdown}
    {onpointermove}
    {onkeydown}
  >
    {@render inner()}
  </svg>
{:else}
  <svg bind:this={svg} viewBox="0 0 {width} {height}" role="img" aria-label={ariaLabel}>
    {@render inner()}
  </svg>
{/if}

<div class="legend muted">
  {#if title}
    <strong>{title}</strong>
  {/if}
  {#each series as s (s.label)}
    <span class="key">
      {#if showSwatches}<span class="swatch {swatch}" style:background={s.color}></span>{/if}
      {s.label}{#if shown !== null}&nbsp;<strong>{format(s.values[shown])}</strong>{/if}
    </span>
  {/each}
</div>

<style>
  svg {
    width: 100%;
    height: auto;
    display: block;
    overflow: visible;
  }

  svg.pan {
    touch-action: pan-y;
  }

  svg:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
    border-radius: var(--shape-xs);
  }

  .grid {
    stroke: var(--outline-variant);
    stroke-dasharray: 2 3;
  }

  .axis {
    stroke: var(--outline-variant);
  }

  svg :global(.tick) {
    font-size: 9px;
    fill: var(--on-surface-variant);
  }

  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    align-items: center;
    margin-top: 0.25rem;
    min-height: 1.4rem;
  }

  .key {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }

  .swatch.bar {
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }

  .swatch.line {
    width: 10px;
    height: 3px;
    border-radius: 2px;
  }
</style>
