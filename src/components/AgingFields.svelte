<script lang="ts">
  import { untrack } from 'svelte'
  import { fromUnit, handSource, isWindowOrdered, mergeAging, neutralProfile, profileAxes, toUnit, WINDOW_KEYS } from '../lib/aging'
  import { canLookupGrapes, foundAging, lookupAging, lookupKey, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import type { PhotoTexts } from '../lib/photoText'
  import { failureText } from '../lib/labels'
  import { settings } from '../lib/settings.svelte'
  import type { Aging } from '../lib/types'
  import NeedsKey from './NeedsKey.svelte'
  import WindowSource from './WindowSource.svelte'

  let {
    aging = $bindable(),
    wine,
    busy = false,
    photoTexts = async () => [],
  }: {
    aging: Aging
    wine: WineDraft & { id?: string }
    /** Another request is filling the wine, so the lookup waits for it and drops a pending answer. */
    busy?: boolean
    /** The text read on the wine's photos, sent with the lookup. */
    photoTexts?: () => Promise<PhotoTexts>
  } = $props()

  let lookingUp = $state(false)
  let lookupNote = $state<string | null>(null)
  // Typed in the display unit and kept as typed, so converting to °C never rewrites the field mid-entry,
  // while external changes to `aging` or `settings.tempUnit` re-sync the displayed values.
  let tempMin = $state(untrack(() => temp(aging.servingMinC)))
  let tempMax = $state(untrack(() => temp(aging.servingMaxC)))
  let lastUnit = settings.tempUnit
  let emittedMin: number | null | undefined = untrack(() => aging.servingMinC)
  let emittedMax: number | null | undefined = untrack(() => aging.servingMaxC)

  function temp(celsius: number | null): number | null {
    return celsius === null ? null : toUnit(celsius, settings.tempUnit)
  }

  function celsius(value: number | null): number | null {
    return value === null ? null : fromUnit(value, settings.tempUnit)
  }

  $effect.pre(() => {
    const unitChanged = settings.tempUnit !== lastUnit
    if (unitChanged) lastUnit = settings.tempUnit
    if (unitChanged || aging.servingMinC !== emittedMin) {
      emittedMin = aging.servingMinC
      tempMin = temp(aging.servingMinC)
    }
    if (unitChanged || aging.servingMaxC !== emittedMax) {
      emittedMax = aging.servingMaxC
      tempMax = temp(aging.servingMaxC)
    }
  })

  function setMin(v: number | null) {
    tempMin = v
    emittedMin = celsius(v)
    aging.servingMinC = emittedMin
  }

  function setMax(v: number | null) {
    tempMax = v
    emittedMax = celsius(v)
    aging.servingMaxC = emittedMax
  }

  function setYear(key: (typeof WINDOW_KEYS)[number], v: number | null) {
    aging[key] = v
    aging.windowSource = handSource(aging)
  }

  // A pending lookup is dropped when the wine changes, another request starts filling it, the user edits a field, or the
  // fields close, so its answer never lands on another wine or overwrites a hand edit.
  // Saving the wine replaces its object; only a change of what the lookup asks about counts.
  let generation = 0
  const key = $derived(lookupKey(wine))
  const values = $derived(JSON.stringify(aging))
  $effect(() => {
    void key
    void busy
    void values
    return () => {
      generation++
      lookingUp = false
    }
  })

  async function lookup() {
    lookingUp = true
    lookupNote = null
    const gen = generation
    const sent = $state.snapshot(wine)
    const result = await lookupAging(settings, settings.model, sent, await photoTexts())
    if (gen !== generation) return
    lookingUp = false
    if (!result.ok) {
      lookupNote = failureText(result.kind, result.detail)
      return
    }
    const found = foundAging(result.data)
    lookupNote = t(found ? 'aging.found' : 'aging.notFound')
    if (!found) return
    aging = mergeAging($state.snapshot(aging), found)
  }
</script>

<NeedsKey
  label={lookingUp ? t('aging.lookingUp') : t('aging.lookup')}
  icon="search"
  link
  disabled={lookingUp || busy || !canLookupGrapes(wine)}
  onclick={lookup}
/>
{#if lookupNote}<p class="muted">{lookupNote}</p>{/if}
{#if aging.windowSource}<WindowSource source={aging.windowSource} />{/if}

<div class="grid">
  {#each WINDOW_KEYS as key (key)}
    <div>
      <label for="aging-{key}">{t(`aging.${key}`)}</label>
      <input
        id="aging-{key}"
        type="number"
        inputmode="numeric"
        min="1800"
        max="2200"
        bind:value={() => aging[key], (v) => setYear(key, v)}
      />
    </div>
  {/each}
</div>
{#if !isWindowOrdered(aging)}<p class="warn">{t('aging.unordered')}</p>{/if}

<span class="label">{t('aging.serving')} (°{settings.tempUnit})</span>
<div class="grid">
  <div>
    <label for="aging-tmin">{t('aging.servingMin')}</label>
    <input
      id="aging-tmin"
      type="number"
      inputmode="decimal"
      step="any"
      bind:value={() => tempMin, setMin}
    />
  </div>
  <div>
    <label for="aging-tmax">{t('aging.servingMax')}</label>
    <input
      id="aging-tmax"
      type="number"
      inputmode="decimal"
      step="any"
      bind:value={() => tempMax, setMax}
    />
  </div>
</div>

<label for="aging-decant">{t('aging.decant')}</label>
<input id="aging-decant" type="number" inputmode="numeric" min="0" bind:value={aging.decantMinutes} />

<span class="label">{t('aging.profile')}</span>
{#if aging.profile}
  {#each profileAxes(wine.color, aging.profile) as axis (axis)}
    <div class="axis">
      <span>{t(`aging.${axis}.low`)}</span>
      <input type="range" min="0" max="10" step="1" aria-label={t(`aging.${axis}.high`)} bind:value={aging.profile[axis]} />
      <span>{t(`aging.${axis}.high`)}</span>
    </div>
  {/each}
  <button type="button" class="link" onclick={() => (aging.profile = null)}>{t('aging.removeProfile')}</button>
{:else}
  <button type="button" class="link" onclick={() => (aging.profile = neutralProfile())}>{t('aging.addProfile')}</button>
{/if}

<style>
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 0.6rem;
  }

  .label {
    display: block;
    margin: 0.9rem 0 0;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .warn {
    color: var(--error);
    font-size: 0.85rem;
    margin: 0.4rem 0 0;
  }

  .axis {
    display: grid;
    grid-template-columns: 5.5rem 1fr 5.5rem;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
    color: var(--on-surface-variant);
    margin: 0.35rem 0;
  }

  .axis > :last-child {
    text-align: right;
  }

  .axis input {
    width: 100%;
    accent-color: var(--primary);
  }
</style>
