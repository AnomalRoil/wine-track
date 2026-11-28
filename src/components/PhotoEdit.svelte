<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { makeThumb, processPhoto } from '../lib/photo'
  import type { Photo } from '../lib/types'
  import Icon from './Icon.svelte'

  let {
    hasPhoto,
    url: storedUrl,
    disabled = false,
  }: { hasPhoto: boolean; url: string | null; disabled?: boolean } = $props()

  /** The picture chosen: undefined while the stored one stays, null once removed. */
  let photo = $state.raw<Photo | null | undefined>(undefined)
  let url = $state<string | null>(null)
  let failed = $state(false)
  /** The photo being resized, resolving to false when it failed and is still the latest choice. */
  let task: Promise<boolean> | null = null
  // Bumped by every choice and on close, so a photo still resizing then is dropped.
  let picks = 0

  const shown = $derived(photo === undefined ? hasPhoto : photo !== null)

  function choose(next: Photo | null) {
    if (url) URL.revokeObjectURL(url)
    url = next && URL.createObjectURL(next.blob)
    photo = next
  }

  function pick(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const current = ++picks
    failed = false
    const pending = resize(file, current)
    task = pending
    void pending.then(() => {
      if (task === pending) task = null
    })
  }

  async function resize(file: File, current: number): Promise<boolean> {
    try {
      const blob = await processPhoto(file)
      const next = { id: crypto.randomUUID(), blob, thumb: await makeThumb(blob) }
      if (current === picks) choose(next)
      return true
    } catch {
      if (current !== picks) return true
      failed = true
      return false
    }
  }

  function remove() {
    picks++
    failed = false
    choose(null)
  }

  /** The preview to show: the stored picture, the one chosen, or null once removed. */
  export function preview(): string | null {
    return shown ? (photo === undefined ? storedUrl : url) : null
  }

  /**
   * The picture to save once a photo being resized is ready: undefined when unchanged, null
   * when removed. Throws when that photo fails, so the save stops while the error shows.
   */
  export async function change(): Promise<Photo | null | undefined> {
    while (task) if (!(await task)) throw new Error('picture unreadable')
    return photo
  }

  $effect(() => () => {
    picks++
    if (url) URL.revokeObjectURL(url)
  })
</script>

<div class="row photo-actions">
  <label class="button">
    <Icon name="camera" size={20} />{t('form.takePhoto')}
    <input type="file" accept="image/*" capture="environment" {disabled} onchange={pick} />
  </label>
  <label class="button">
    <Icon name="image" size={20} />{shown ? t('form.changePhoto') : t('form.addPhoto')}
    <input type="file" accept="image/*" {disabled} onchange={pick} />
  </label>
  {#if shown}
    <button type="button" class="link" {disabled} onclick={remove}>{t('form.removePhoto')}</button>
  {/if}
</div>
{#if failed}<p class="error">{t('form.photoFailed')}</p>{/if}

<style>
  .photo-actions {
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 1rem;
    margin-top: 0.75rem;
  }
</style>
