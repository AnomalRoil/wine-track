<!-- @component Crops and turns a photo with a draggable rectangle; the photo keeps its original so the crop can change later. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { dragCrop, FULL_CROP, rotateCrop, sameCrop, type Crop, type Handle } from '../lib/crop'
  import { t } from '../lib/i18n.svelte'
  import { cropPhoto, renderCrop } from '../lib/photo'
  import type { Photo } from '../lib/types'
  import Icon from './Icon.svelte'

  let { photo, ondone, oncancel }: { photo: Photo; ondone: (photo: Photo) => unknown; oncancel: () => void } = $props()

  const HANDLES = ['nw', 'ne', 'sw', 'se'] as const
  const initial = untrack(() => photo.crop ?? FULL_CROP)
  let crop = $state<Crop>(initial)
  let url = $state<string | null>(null)
  let busy = $state(false)
  let failed = $state(false)
  let frame = $state<HTMLElement>()

  // A drag reassigns `crop`; only a turn redraws the image under it.
  const rotation = $derived(crop.rotation)
  let closed = false
  $effect(() => () => (closed = true))

  // The original turned as the crop says; the rectangle is drawn over it.
  $effect(() => {
    const original = untrack(() => photo.original ?? photo.blob)
    let cancelled = false
    let created: string | null = null
    const turned = rotation === 0 ? Promise.resolve(original) : renderCrop(original, { ...FULL_CROP, rotation })
    turned
      .then((blob) => {
        if (cancelled) return
        created = URL.createObjectURL(blob)
        url = created
      })
      .catch(() => {
        if (!cancelled) failed = true
      })
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  })

  let drag: { handle: Handle; from: Crop; x: number; y: number } | null = null

  function down(e: PointerEvent, handle: Handle) {
    e.stopPropagation()
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    drag = { handle, from: crop, x: e.clientX, y: e.clientY }
  }

  function move(e: PointerEvent) {
    if (!drag) return
    const rect = frame?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return
    crop = dragCrop(drag.from, drag.handle, (e.clientX - drag.x) / rect.width, (e.clientY - drag.y) / rect.height)
  }

  function up() {
    drag = null
  }

  async function apply() {
    if (sameCrop(crop, initial)) return oncancel()
    busy = true
    failed = false
    try {
      // IndexedDB cannot store the state proxy.
      const next = await cropPhoto(photo, $state.snapshot(crop))
      // Closed with Escape or Cancel while encoding: the crop is dropped.
      if (!closed) await ondone(next)
    } catch {
      failed = true
    } finally {
      busy = false
    }
  }

  const pct = (v: number) => `${v * 100}%`
</script>

<div class="crop">
  <div class="stage">
    {#if url}
      <div class="frame" bind:this={frame}>
        <img src={url} alt="" draggable="false" />
        <div class="shade">
          <div class="hole" style:left={pct(crop.x)} style:top={pct(crop.y)} style:width={pct(crop.width)} style:height={pct(crop.height)}></div>
        </div>
        <div
          class="rect"
          style:left={pct(crop.x)}
          style:top={pct(crop.y)}
          style:width={pct(crop.width)}
          style:height={pct(crop.height)}
          role="img"
          aria-label={t('photos.cropArea')}
          onpointerdown={(e) => down(e, 'move')}
          onpointermove={move}
          onpointerup={up}
          onpointercancel={up}
        >
          <!-- Pointer capture sends a handle's moves to it; they bubble to the rectangle. -->
          {#each HANDLES as handle (handle)}
            <span class="handle {handle}" role="presentation" onpointerdown={(e) => down(e, handle)}></span>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  {#if failed}<p class="error">{t('photos.cropFailed')}</p>{/if}
  <div class="actions">
    <button type="button" class="icon" aria-label={t('photos.rotate')} disabled={busy} onclick={() => (crop = rotateCrop(crop))}><Icon name="rotate" /></button>
    <button type="button" class="link" disabled={busy} onclick={() => (crop = FULL_CROP)}>{t('photos.resetCrop')}</button>
    <span class="grow"></span>
    <button type="button" class="link" disabled={busy} onclick={oncancel}>{t('form.cancel')}</button>
    <button type="button" class="primary" disabled={busy || !url} onclick={apply}>{t('photos.applyCrop')}</button>
  </div>
</div>

<style>
  .crop {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    padding: 1.5rem;
  }

  .frame {
    position: relative;
    touch-action: none;
    user-select: none;
  }

  .frame img {
    display: block;
    max-width: calc(100vw - 3rem);
    max-height: calc(100dvh - 12rem);
    -webkit-user-drag: none;
  }

  .shade {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .hole {
    position: absolute;
    box-shadow: 0 0 0 100vmax rgb(0 0 0 / 55%);
  }

  .rect {
    position: absolute;
    border: 2px solid #fff;
    cursor: move;
    touch-action: none;
  }

  /* 44px touch targets centered on the corners, drawn as small squares. */
  .handle {
    position: absolute;
    top: 0;
    left: 0;
    width: 44px;
    height: 44px;
    transform: translate(-50%, -50%);
    touch-action: none;
  }

  .handle::after {
    content: '';
    position: absolute;
    inset: 13px;
    border-radius: 3px;
    background: #fff;
  }

  .nw,
  .se {
    cursor: nwse-resize;
  }

  .ne,
  .sw {
    cursor: nesw-resize;
  }

  .ne,
  .se {
    left: 100%;
  }

  .sw,
  .se {
    top: 100%;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem;
  }

  .actions .icon,
  .actions .link {
    color: #fff;
  }

  .error {
    margin: 0 1rem;
  }
</style>
