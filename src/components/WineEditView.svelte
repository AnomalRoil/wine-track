<!-- @component Full wine edit form with photo replacement, online details lookup, and stale-save rebasing. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { changedExtras, extrasOf, valuePatch, type Extras } from '../lib/details'
  import { today } from '../lib/due'
  import { changedFields, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { patchWine, store, storeGeneration, type Patched } from '../lib/store.svelte'
  import type { Photo, Wine } from '../lib/types'
  import DetailsLookup from './DetailsLookup.svelte'
  import PhotoEdit from './PhotoEdit.svelte'
  import WineForm from './WineForm.svelte'

  let {
    wine,
    photoUrl,
    ondone,
  }: {
    wine: Wine
    photoUrl: string | null
    ondone: () => void
  } = $props()

  function editable(w: Wine): WineDraft {
    const { name, producer, vintage, grapes, grapeShares, region, appellation, country, color, sizeCl, tags, lwin } = $state.snapshot(w)
    return { name, producer, vintage, grapes, grapeShares, region, appellation, country, color, sizeCl, tags, lwin }
  }

  /** The draft as the editor opened, so a save leaves fields changed meanwhile, like an imported code, alone. */
  let opened = untrack(() => editable(wine))
  let draft = $state<WineDraft>(untrack(() => editable(wine)))
  /** The photo the editor replaces, as the wine had it when the editor opened or rebased. */
  let openedPhotoId = $state<string | null>(untrack(() => wine.photoId))
  /** The window and value under edit, which only a details lookup changes. */
  let openedExtras: Extras = untrack(() => extrasOf(wine))
  let extras = $state<Extras>(untrack(() => extrasOf(wine)))
  let since = storeGeneration()
  let saving = $state(false)
  let problem = $state<'stale' | 'failed' | null>(null)
  // Bumped on close/unmount so a save still pending then does not close the next editor.
  let session = 0
  $effect(() => () => void session++)
  let photoEdit = $state<PhotoEdit>()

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
      let photo: Photo | null | undefined
      try {
        photo = await photoEdit?.change()
      } catch {
        // The picture could not be read; PhotoEdit shows why and the form stays open.
        return
      }
      if (current !== session) return
      const fields = changedFields($state.snapshot(draft), opened)
      const { value, ...agingChanges } = changedExtras($state.snapshot(extras), openedExtras)
      const date = today()
      const picture = photo === undefined ? undefined : { photo, replaces: openedPhotoId }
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
    openedPhotoId = wine.photoId
    draft = { ...editable(wine), ...kept }
    openedExtras = extrasOf(wine)
    extras = { ...extrasOf(wine), ...keptExtras }
  }
</script>

<WineForm
  bind:draft
  title={t('form.editWine')}
  photoUrl={photoEdit ? photoEdit.preview() : photoUrl}
  saving={saving || store.restoring}
  onsave={saveEdit}
  oncancel={cancelEdit}
>
  {#snippet photoNote()}
    <!-- A different stored picture after a stale save drops the pending choice, so the user checks it first. -->
    {#key openedPhotoId}
      <PhotoEdit bind:this={photoEdit} hasPhoto={!!wine.photoId} url={photoUrl} />
    {/key}
  {/snippet}
  {#snippet lookup(typed: () => WineDraft, commitTyped: () => void, dropGrapeLookup: () => void)}
    <DetailsLookup bind:draft bind:extras {typed} {commitTyped} {dropGrapeLookup} disabled={saving || store.restoring} />
  {/snippet}
  {#snippet extra()}
    {#if problem}<p class="error">{t(problem === 'stale' ? 'form.stale' : 'form.saveFailed')}</p>{/if}
  {/snippet}
</WineForm>
