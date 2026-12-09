<script lang="ts">
  import { barPath, labelStride, niceMax, type Series } from '../lib/chart'
  import ChartFrame from './ChartFrame.svelte'

  let {
    labels,
    series,
    titles = labels,
  }: {
    labels: string[]
    series: Series[]
    /** Full name of each column for the readout, e.g. "March 2026" for "Mar". */
    titles?: string[]
  } = $props()

  const W = 340
  const H = 150
  const TOP = 12
  const BOTTOM = H - 18
  const LEFT = 22

  let selected = $state<number | null>(null)
  // A shrunk dataset can leave the selection past its end.
  const shown = $derived(selected !== null && selected < labels.length ? selected : null)

  const max = $derived(niceMax(Math.max(0, ...series.flatMap((s) => s.values))))
  const slot = $derived(labels.length > 0 ? (W - LEFT) / labels.length : 0)
  const gap = 2
  const seriesCount = $derived(Math.max(1, series.length))
  const barWidth = $derived(Math.max(2, (slot * 0.75 - gap * (seriesCount - 1)) / seriesCount))
  const stride = $derived(labelStride(labels.length, 12))

  function y(v: number): number {
    return BOTTOM - (v / max) * (BOTTOM - TOP)
  }

  function toggle(i: number) {
    selected = selected === i ? null : i
  }

  function onBarKeydown(e: KeyboardEvent, i: number) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      toggle(i)
    }
  }
</script>

{#if labels.length > 0}
  <ChartFrame
    width={W}
    height={H}
    top={TOP}
    bottom={BOTTOM}
    left={LEFT}
    {series}
    title={shown !== null ? titles[shown] : null}
    {shown}
    swatch="bar"
    showSwatches={series.length > 1}
    maxLabel={String(max)}
    zeroLabel="0"
  >
    {#each labels as label, i (i)}
      {@const x0 = LEFT + i * slot + (slot - (barWidth * seriesCount + gap * (seriesCount - 1))) / 2}
      {#if shown === i}
        <rect class="highlight" x={LEFT + i * slot} y={TOP} width={slot} height={BOTTOM - TOP} />
      {/if}
      {#each series as s, j (s.label)}
        <path d={barPath(x0 + j * (barWidth + gap), barWidth, BOTTOM - y(s.values[i]), BOTTOM)} fill={s.color} />
      {/each}
      {#if i % stride === 0}
        <text class="tick" x={LEFT + (i + 0.5) * slot} y={H - 4} text-anchor="middle">{label}</text>
      {/if}
      <rect
        class="hit"
        role="button"
        tabindex="0"
        aria-pressed={shown === i}
        aria-label={titles[i]}
        x={LEFT + i * slot}
        y={0}
        width={slot}
        height={H}
        rx="2"
        onclick={() => toggle(i)}
        onkeydown={(e) => onBarKeydown(e, i)}
      >
        <title>{titles[i]}: {series.map((s) => `${s.label} ${s.values[i]}`).join(', ')}</title>
      </rect>
    {/each}
  </ChartFrame>
{/if}

<style>
  .highlight {
    fill: var(--outline-variant);
    opacity: 0.5;
  }

  .hit {
    fill: transparent;
    cursor: pointer;
    outline: none;
  }

  .hit:focus-visible {
    stroke: var(--primary);
    stroke-width: 1.5;
  }
</style>
