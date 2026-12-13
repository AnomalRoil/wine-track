<!-- @component Full wine edit form with its photos, online details lookup, and stale-save rebasing. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { changedExtras, extrasOf, valuePatch, type Extras } from '../lib/details'
  import { today } from '../lib/due'
  import { changedFields, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { PhotoDraft } from '../lib/photoDraft.svelte'
  import { sameIds } from '../lib/photos'
  import { patchWine, store, storeGeneration, type Patched } from '../lib/store.svelte'
  import type { Wine } from '../lib/types'
  import DetailsLookup from './DetailsLookup.svelte'
  import PhotoEdit from './PhotoEdit.svelte'
  import WineForm from './WineForm.svelte'

  let { wine, ondone }: { wine: Wine; ondone: () => void } = $props()

  function editable(w: Wine): WineDraft {
    const { name, producer, vintage, grapes, grapeShares, region, appellation, site, designation, country, color, sizeCl, tags, lwin } = $state.snapshot(w)
    return { name, producer, vintage, grapes, grapeShares, region, appellation, site, designation, country, color, sizeCl, tags, lwin }
  }

  /** The draft as the editor opened, so a save leaves fields changed meanwhile, like an imported code, alone. */
  let opened = untrack(() => editable(wine))
  let draft = $state<WineDraft>(untrack(() => editable(wine)))
  /** The photos the editor replaces, as the wine had them when the editor opened or rebased. */
  let openedPhotoIds = untrack(() => [...wine.photoIds])
  let photos = $state.raw(untrack(() => new PhotoDraft(wine.photoIds)))
  /** The window and value under edit, which only a details lookup changes. */
  let openedExtras: Extras = untrack(() => extrasOf(wine))
  let extras = $state<Extras>(untrack(() => extrasOf(wine)))
  let since = storeGeneration()
  let saving = $state(false)
  let problem = $state<'stale' | 'failed' | null>(null)
  // Bumped on close/unmount so a save still pending then does not close the next editor.
  let session = 0
  $effect(() => () => {
    session++
    photos.reset()
  })

  function cancelEdit() {
    session++
    ondone()
  }

  async function saveEdit() {
    if (saving || store.restoring) return
    const current = session
    saving = true
    let saved: Patched
    try {
      let change: Awaited<ReturnType<PhotoDraft['change']>>
      try {
        change = await photos.change(openedPhotoIds)
      } catch {
        // A photo could not be read; PhotoEdit shows why and the form stays open.
        return
      }
      if (current !== session) return
      const fields = changedFields($state.snapshot(draft), opened)
      const { value, ...agingChanges } = changedExtras($state.snapshot(extras), openedExtras)
      const date = today()
      const picture = change && { ...change, replaces: openedPhotoIds }
      saved = await patchWine(
        wine.id,
        (w) => ({ ...agingChanges, ...(value === undefined ? {} : valuePatch(w, value, date)), ...fields }),
        since,
        picture,
      )
    } finally {
      saving = false
    }
    if (current !== session) return
    if (saved === 'saved') {
      ondone()
      return
    }
    problem = saved
    if (saved === 'failed') return
    // Rebase the kept changes onto the wine as it is now, so the next Save writes what the form shows.
    since = storeGeneration()
    const kept = changedFields($state.snapshot(draft), opened)
    const keptExtras = changedExtras($state.snapshot(extras), openedExtras)
    opened = editable(wine)
    // Different stored photos drop the pending changes to them, so the user checks them first.
    if (!sameIds(openedPhotoIds, wine.photoIds)) {
      openedPhotoIds = [...wine.photoIds]
      photos.reset()
      photos = new PhotoDraft(wine.photoIds)
    }
    draft = { ...editable(wine), ...kept }
    openedExtras = extrasOf(wine)
    extras = { ...extrasOf(wine), ...keptExtras }
  }
</script>

<WineForm
  bind:draft
  title={t('form.editWine')}
  photoTexts={() => photos.texts()}
  saving={saving || store.restoring}
  onsave={saveEdit}
  oncancel={cancelEdit}
>
  {#snippet photoNote()}
    <PhotoEdit {photos} />
  {/snippet}
  {#snippet lookup(typed: () => WineDraft, commitTyped: () => void, dropGrapeLookup: () => void)}
    <DetailsLookup
      bind:draft
      bind:extras
      {typed}
      {commitTyped}
      {dropGrapeLookup}
      disabled={saving || store.restoring}
      photoTexts={() => photos.texts()}
    />
  {/snippet}
  {#snippet extra()}
    {#if problem}<p class="error">{t(problem === 'stale' ? 'form.stale' : 'form.saveFailed')}</p>{/if}
  {/snippet}
</WineForm>
