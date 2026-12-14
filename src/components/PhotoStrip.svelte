<!-- @component Thumbnails of photos that open the full-screen viewer, with the actions the caller allows. -->
<script lang="ts">
  import { getPhoto } from '../lib/db'
  import { t } from '../lib/i18n.svelte'
  import type { Photo } from '../lib/types'
  import Icon from './Icon.svelte'
  import PhotoViewer from './PhotoViewer.svelte'

  let {
    ids,
    pending = {},
    cover = false,
    thumbs = true,
    removeOnThumbs = true,
    onremove,
    oncover,
    oncrop,
    ontext,
    onadd,
    onreplace,
    pickDisabled = false,
  }: {
    ids: string[]
    /** Photos taken in an open form, not stored yet. */
    pending?: Record<string, Photo>
    /** Marks the first photo as the cover. */
    cover?: boolean
    /** False to show no thumbnails, only the viewer that open() starts. */
    thumbs?: boolean
    /** False to offer Remove in the viewer only. */
    removeOnThumbs?: boolean
    onremove?: (id: string) => void
    oncover?: (id: string) => void
    oncrop?: (id: string, photo: Photo) => unknown
    /** Saves the text edited on a photo; the viewer shows the text only when set. */
    ontext?: (id: string, text: string) => Promise<boolean> | boolean
    onadd?: (file: File) => Promise<string | null>
    onreplace?: (id: string, file: File) => Promise<string | null>
    pickDisabled?: boolean
  } = $props()

  let urls = $state<Record<string, string>>({})
  let viewing = $state<number | null>(null)

  async function load(id: string): Promise<Photo | undefined> {
    return pending[id] ?? (await getPhoto(id))
  }

  $effect(() => {
    if (!thumbs) return
    const created: string[] = []
    let cancelled = false
    urls = {}
    for (const id of ids) {
      load(id).then((photo) => {
        if (!photo || cancelled) return
        const url = URL.createObjectURL(photo.thumb ?? photo.blob)
        created.push(url)
        urls[id] = url
      })
    }
    return () => {
      cancelled = true
      created.forEach((u) => URL.revokeObjectURL(u))
    }
  })

  // Removing the last photo unmounts the viewer before it can close itself.
  $effect(() => {
    if (ids.length === 0) viewing = null
  })

  /** Opens the viewer on the photo at `index`. */
  export function open(index: number) {
    viewing = index
  }
</script>

{#if thumbs && ids.length > 0}
  <div class="photos">
    {#each ids as id, i (id)}
      <span class="thumb">
        <button type="button" class="open" aria-label={t('photos.open', { n: i + 1 })} onclick={() => open(i)}>
          {#if urls[id]}<img src={urls[id]} alt="" />{/if}
        </button>
        {#if cover && i === 0 && ids.length > 1}<span class="badge">{t('photos.cover')}</span>{/if}
        {#if onremove && removeOnThumbs}
          <button type="button" class="remove" aria-label={t('form.removePhoto')} onclick={() => onremove(id)}><Icon name="close" size={16} /></button>
        {/if}
      </span>
    {/each}
  </div>
{/if}

{#if viewing !== null && ids.length > 0}
  <PhotoViewer {ids} start={viewing} {load} onclose={() => (viewing = null)} {onremove} {oncover} {oncrop} {ontext} {onadd} {onreplace} {pickDisabled} />
{/if}

<style>
  .photos {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0.5rem 0;
  }

  .thumb {
    position: relative;
  }

  .open {
    display: block;
    width: 4.5rem;
    height: 4.5rem;
    padding: 0;
    overflow: hidden;
    border-radius: var(--shape-xs);
  }

  .open img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .badge {
    position: absolute;
    bottom: 0.25rem;
    left: 50%;
    transform: translateX(-50%);
    padding: 0 0.35rem;
    border-radius: var(--shape-full);
    background: var(--primary);
    color: var(--on-primary);
    font-size: 0.7rem;
    font-weight: 650;
    pointer-events: none;
  }

  .remove {
    position: absolute;
    top: -0.5rem;
    right: -0.5rem;
    width: 2rem;
    height: 2rem;
    min-height: 0;
    padding: 0;
    border-radius: var(--shape-full);
    background: var(--surface);
  }

  /* A 44px touch target around the small visible button. */
  .remove::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
</style>
