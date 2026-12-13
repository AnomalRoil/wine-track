<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { Photo, TastingSheet, WineColor } from '../lib/types'
  import ChipInput from './ChipInput.svelte'
  import RatingDial from './RatingDial.svelte'
  import TastingSheetForm from './TastingSheetForm.svelte'

  let {
    date = $bindable(),
    rating = $bindable(),
    notes = $bindable(),
    sheet = $bindable(),
    pending = $bindable(),
    processing = $bindable(0),
    detailed = false,
    color,
  }: {
    date: string
    rating: number
    notes: string
    sheet: TastingSheet
    pending: Record<string, Photo>
    /** Photos still being resized; saving now would drop them. */
    processing?: number
    /** Whether the detailed sheet starts open. */
    detailed?: boolean
    color: WineColor
  } = $props()

  const id = $props.id()
  let open = $state(untrack(() => detailed))
  let photoFailed = $state(false)
  let peopleInput: ChipInput | undefined = $state()

  /** Commits text still typed in the people field; call it before saving. */
  export function commit() {
    peopleInput?.commit()
  }
</script>

<label for="{id}-date">{t('tasting.date')}</label>
<input id="{id}-date" type="date" bind:value={date} required />

<span id="{id}-rating" class="dial-label">{t('tasting.rating')}</span>
<RatingDial bind:value={rating} labelledBy="{id}-rating" />

<label for="{id}-notes">{t('tasting.notes')}</label>
<textarea id="{id}-notes" rows="3" bind:value={notes}></textarea>

<label for="{id}-place">{t('tasting.place')}</label>
<input id="{id}-place" type="text" bind:value={sheet.place} />
<label for="{id}-people">{t('tasting.people')}</label>
<ChipInput bind:this={peopleInput} bind:values={sheet.people} id="{id}-people" placeholder={t('tasting.addPerson')} />

<button type="button" class="link" aria-expanded={open} onclick={() => (open = !open)}>
  {open ? '−' : '+'} {t('tasting.sheet')}
</button>
{#if !open && photoFailed}<p class="error">{t('tasting.photoFailed')}</p>{/if}
{#if open || processing > 0}
  <div hidden={!open}>
    <TastingSheetForm bind:sheet bind:pending bind:processing bind:photoFailed {color} />
  </div>
{/if}

<style>
  .dial-label {
    display: block;
    margin: 0.7rem 0 0.25rem;
    font-size: 0.85rem;
    color: var(--on-surface-variant);
  }

  .link {
    margin-top: 0.5rem;
  }
</style>
