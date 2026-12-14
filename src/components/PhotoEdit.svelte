<!--
@component The photos of a wine form: add, remove, make cover and crop, kept in a PhotoDraft until the form saves.
The text of a stored photo is the exception: it belongs to the photo, so an edit saves at once.
-->
<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import type { PhotoDraft } from '../lib/photoDraft.svelte'
  import { MAX_PHOTOS } from '../lib/photos'
  import { savePhotoTexts } from '../lib/store.svelte'
  import PhotoPicker from './PhotoPicker.svelte'
  import PhotoStrip from './PhotoStrip.svelte'

  let { photos }: { photos: PhotoDraft } = $props()
</script>

<div class="strip">
  <PhotoStrip
    ids={photos.ids}
    pending={photos.pending}
    cover
    onremove={(id) => photos.remove(id)}
    oncover={(id) => photos.cover(id)}
    oncrop={(id, photo) => photos.crop(id, photo)}
    ontext={(id, text) => photos.setText(id, text) || savePhotoTexts({ [id]: text })}
  />
</div>
<PhotoPicker onpick={(file) => photos.add(file)} disabled={photos.full} />
{#if photos.full}
  <p class="muted">{t('photos.full', { n: MAX_PHOTOS })}</p>
{/if}
{#if photos.processing > 0}
  <p class="muted" role="status">{t('form.preparingPhoto')}</p>
{/if}
{#if photos.failed}
  <p class="error">
    {t('form.photoFailed')}
    <button type="button" class="link" onclick={() => photos.dismiss()}>{t('form.discardPhoto')}</button>
  </p>
{/if}

<style>
  .strip :global(.photos) {
    justify-content: center;
  }

  p {
    text-align: center;
  }
</style>
