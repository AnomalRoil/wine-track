<script lang="ts">
  import { labelStride, niceMax, type Series } from '../lib/chart'
  import ChartFrame from './ChartFrame.svelte'

  let {
    labels,
    series,
    titles = labels,
    format,
  }: {
    labels: string[]
    series: Series[]
    titles?: string[]
    format: (n: number) => string
  } = $props()

  const W = 340
  const H = 160
  const TOP = 12
  const BOTTOM = H - 18
  const LEFT = 4
  const RIGHT = W - 4

  let selected = $state<number | null>(null)
  let svg = $state<SVGSVGElement>()

  const max = $derived(niceMax(Math.max(0, ...series.flatMap((s) => s.values))))
  const stride = $derived(labelStride(labels.length, 6))
  // A shrunk dataset can leave the selection past its end.
  const active = $derived(
    labels.length === 0 ? -1 : selected !== null && selected < labels.length ? selected : labels.length - 1,
  )

  function x(i: number): number {
    return labels.length < 2 ? (LEFT + RIGHT) / 2 : LEFT + (i / (labels.length - 1)) * (RIGHT - LEFT)
  }

  function y(v: number): number {
    return BOTTOM - (v / max) * (BOTTOM - TOP)
  }

  function pick(e: PointerEvent) {
    if (labels.length === 0 || !svg) return
    const box = svg.getBoundingClientRect()
    if (box.width === 0) return
    const px = ((e.clientX - box.left) / box.width) * W
    const step = labels.length < 2 ? 1 : (RIGHT - LEFT) / (labels.length - 1)
    selected = Math.min(labels.length - 1, Math.max(0, Math.round((px - LEFT) / step)))
  }

  function onKeydown(e: KeyboardEvent) {
    if (labels.length === 0) return
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      selected = Math.max(0, active - 1)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      selected = Math.min(labels.length - 1, active + 1)
    } else if (e.key === 'Home') {
      e.preventDefault()
      selected = 0
    } else if (e.key === 'End') {
      e.preventDefault()
      selected = labels.length - 1
    }
  }

  const slider = $derived(
    active >= 0
      ? {
          min: 0,
          max: Math.max(0, labels.length - 1),
          now: active,
          text: `${titles[active]}: ${series.map((s) => `${s.label} ${format(s.values[active])}`).join(', ')}`,
        }
      : null,
  )
</script>

{#if labels.length > 0 && active >= 0}
  <ChartFrame
    bind:svg
    width={W}
    height={H}
    top={TOP}
    bottom={BOTTOM}
    left={LEFT}
    right={RIGHT}
    {series}
    title={titles[active]}
    shown={active}
    {format}
    swatch="line"
    maxLabel={format(max)}
    tickPosition="above"
    {slider}
    onpointerdown={pick}
    onpointermove={(e) => (e.buttons > 0 || e.pointerType === 'mouse' ? pick(e) : undefined)}
    onkeydown={onKeydown}
  >
    <line class="cross" x1={x(active)} x2={x(active)} y1={TOP} y2={BOTTOM} />
    {#each series as s (s.label)}
      <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} stroke={s.color} />
      <circle class="marker" cx={x(active)} cy={y(s.values[active])} r="4" fill={s.color} />
    {/each}
    {#each labels as label, i (i)}
      {#if i % stride === 0 || i === labels.length - 1}
        <text
          class="tick"
          x={x(i)}
          y={H - 4}
          text-anchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}>{label}</text
        >
      {/if}
    {/each}
  </ChartFrame>
{/if}

<style>
  polyline {
    fill: none;
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .marker {
    stroke: var(--surface-container-low);
    stroke-width: 2;
  }

  .cross {
    stroke: var(--outline-variant);
  }
</style>
