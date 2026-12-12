<script lang="ts">
  import { untrack } from 'svelte'
  import { today } from '../lib/due'
  import { t } from '../lib/i18n.svelte'
  import { saveTasting, store, storeGeneration } from '../lib/store.svelte'
  import { emptySheet, hasDetails, tastingSave } from '../lib/tasting'
  import type { Photo, Tasting, WineColor } from '../lib/types'
  import TastingFields from './TastingFields.svelte'

  let {
    wineId,
    color,
    tasting,
    ondone,
  }: { wineId: string; color: WineColor; tasting?: Tasting; ondone: () => void } = $props()

  // The form edits a copy; the stored tasting is only needed to diff its photos on save.
  let initial = untrack(() => $state.snapshot(tasting))
  let since = storeGeneration()
  let date = $state(initial?.date ?? today())
  let rating = $state(initial?.rating ?? 3.5)
  let notes = $state(initial?.notes ?? '')
  let sheet = $state(initial?.sheet ?? emptySheet())
  const detailed = initial?.sheet !== undefined && hasDetails(initial.sheet)
  let pending = $state<Record<string, Photo>>({})
  let processing = $state(0)
  let saving = $state(false)
  // Bumped when the form closes, so a write still pending then does not close the next form.
  let session = 0
  $effect(() => () => void session++)
  /** The tasting or its wine changed while the form was open, so the save was dropped. */
  let stale = $state(false)
  let fields: TastingFields | undefined = $state()

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    if (processing > 0 || saving || store.restoring) return
    const current = session
    saving = true
    fields?.commit()
    const { tasting: saved, added, removedPhotoIds } = tastingSave(
      { id: initial?.id ?? crypto.randomUUID(), wineId, date, rating, notes },
      $state.snapshot(sheet),
      $state.snapshot(pending),
      initial?.sheet?.photoIds,
    )
    let ok: boolean
    try {
      ok = await saveTasting(saved, { since, edit: initial !== undefined, added, removedPhotoIds })
    } finally {
      saving = false
    }
    if (current !== session) return
    stale = !ok
    if (ok) return ondone()
    // The next Save applies the kept draft to the tasting as it is now.
    since = storeGeneration()
    const latest = initial && store.tastings.find((t) => t.id === initial?.id)
    if (!latest) return
    const before = new Set(initial?.sheet?.photoIds)
    initial = $state.snapshot(latest)
    // A restore may have dropped stored photos the draft still points at, or brought new ones:
    // keep only photos that still exist or were added in this form, plus the restored ones.
    const stored = latest.sheet?.photoIds ?? []
    const restored = stored.filter((id) => !before.has(id) && !sheet.photoIds.includes(id))
    sheet.photoIds = [...sheet.photoIds.filter((id) => stored.includes(id) || id in pending), ...restored]
  }
</script>

<form class="card" onsubmit={submit}>
  <fieldset disabled={saving || store.restoring}>
    {#if stale}<p class="error">{t('form.stale')}</p>{/if}
    <TastingFields
      bind:this={fields}
      bind:date
      bind:rating
      bind:notes
      bind:sheet
      bind:pending
      bind:processing
      {detailed}
      {color}
    />

    <div class="row">
      <button type="button" disabled={saving} onclick={ondone}>{t('form.cancel')}</button>
      <button type="submit" class="primary grow" disabled={processing > 0 || saving || store.restoring}>{t('tasting.save')}</button>
    </div>
  </fieldset>
</form>

<style>
  .row {
    margin-top: 0.75rem;
  }
</style>
