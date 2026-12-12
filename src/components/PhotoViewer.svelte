<!--
@component Full-screen photo viewer: pinch or double-tap to zoom, drag to pan, swipe or arrows
between photos, and, when the caller allows them, make cover, crop and remove.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import type { Photo } from '../lib/types'
  import { clampView, fitSize, pinchView, swipeStep, toggleZoom, UNZOOMED, type Point, type View } from '../lib/zoom'
  import Icon from './Icon.svelte'
  import ModalDialog from './ModalDialog.svelte'
  import PhotoCrop from './PhotoCrop.svelte'

  let {
    ids,
    start = 0,
    load,
    onclose,
    onremove,
    oncover,
    oncrop,
  }: {
    ids: string[]
    start?: number
    load: (id: string) => Promise<Photo | undefined>
    onclose: () => void
    onremove?: (id: string) => void
    oncover?: (id: string) => void
    /** Saves `photo`, the recropped `id`; the viewer shows it once `ids` holds it. */
    oncrop?: (id: string, photo: Photo) => unknown
  } = $props()

  const titleId = `viewer-${crypto.randomUUID()}`
  /** The photo shown, followed across reorders and crops. */
  let currentId = $state(untrack(() => ids[Math.min(start, ids.length - 1)]))
  const index = $derived(Math.max(0, ids.indexOf(currentId)))
  let photo = $state.raw<Photo | null>(null)
  let url = $state<string | null>(null)
  let natural = { width: 0, height: 0 }
  let view = $state<View>(UNZOOMED)
  let cropping = $state(false)
  let stage = $state<HTMLElement>()
  /** The stage size and the image shown whole in it, read when a gesture starts. */
  let box = { width: 0, height: 0 }
  let fitted = { width: 0, height: 0 }

  // A removed photo gives way to the one now at its place; no photo left closes the viewer.
  let lastIndex = untrack(() => index)
  $effect(() => {
    if (ids.length === 0) {
      onclose()
      return
    }
    if (ids.includes(currentId)) lastIndex = ids.indexOf(currentId)
    else currentId = ids[Math.min(lastIndex, ids.length - 1)]
  })

  $effect(() => {
    const id = currentId
    let cancelled = false
    let created: string | null = null
    untrack(() => {
      view = UNZOOMED
      cropping = false
    })
    load(id)
      .then((p) => {
        if (cancelled || !p) return
        photo = p
        created = URL.createObjectURL(p.blob)
        url = created
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  })

  function go(step: number) {
    const next = index + step
    if (next >= 0 && next < ids.length) currentId = ids[next]
  }

  /** Pointers on the stage, by id. */
  const pointers = new Map<number, Point>()
  /** Where the current one- or two-finger gesture started. */
  let gesture: { view: View; from: Point; distance: number; at: number; moved: boolean; pinched: boolean } | null = null
  let lastTap: { at: number; point: Point } | null = null

  /** A client point relative to the stage center. */
  function local(x: number, y: number): Point {
    const rect = stage!.getBoundingClientRect()
    return { x: x - rect.left - rect.width / 2, y: y - rect.top - rect.height / 2 }
  }

  function centroid(): { point: Point; distance: number } {
    const [a, b] = [...pointers.values()]
    if (!b) return { point: a, distance: 0 }
    return { point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(a.x - b.x, a.y - b.y) }
  }

  function begin(pinched: boolean) {
    const rect = stage!.getBoundingClientRect()
    box = { width: rect.width, height: rect.height }
    fitted = fitSize(natural, box)
    const { point, distance } = centroid()
    gesture = { view, from: point, distance, at: Date.now(), moved: false, pinched }
  }

  function down(e: PointerEvent) {
    if (pointers.size >= 2) return
    stage?.setPointerCapture?.(e.pointerId)
    pointers.set(e.pointerId, local(e.clientX, e.clientY))
    begin(pointers.size === 2 || (gesture?.pinched ?? false))
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId) || !gesture) return
    pointers.set(e.pointerId, local(e.clientX, e.clientY))
    const { point, distance } = centroid()
    const dx = point.x - gesture.from.x
    const dy = point.y - gesture.from.y
    if (Math.hypot(dx, dy) > 8) gesture.moved = true
    if (pointers.size === 2) {
      view = pinchView(gesture.view, gesture.from, point, distance / gesture.distance, fitted, box)
    } else if (gesture.view.scale > 1) {
      view = clampView({ ...gesture.view, x: gesture.view.x + dx, y: gesture.view.y + dy }, fitted, box)
    }
  }

  function up(e: PointerEvent) {
    const end = pointers.get(e.pointerId)
    if (!end || !gesture) return
    pointers.delete(e.pointerId)
    // One finger of a pinch lifted: the other carries on as a pan.
    if (pointers.size === 1) return begin(true)
    const { from, moved, pinched, at } = gesture
    gesture = null
    if (e.type === 'pointercancel' || pinched) return
    if (moved) {
      if (view.scale === 1) go(swipeStep(end.x - from.x, end.y - from.y, box.width))
      return
    }
    if (Date.now() - at > 300) return
    if (lastTap && Date.now() - lastTap.at < 300 && Math.hypot(end.x - lastTap.point.x, end.y - lastTap.point.y) < 30) {
      view = toggleZoom(view, end, fitted, box)
      lastTap = null
    } else {
      lastTap = { at: Date.now(), point: end }
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (cropping) return
    if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
  }

  function remove() {
    onremove?.(currentId)
  }

  async function cropped(next: Photo) {
    const id = currentId
    await oncrop?.(id, next)
    if (ids.includes(next.id)) currentId = next.id
    cropping = false
  }
</script>

<svelte:window {onkeydown} />

<ModalDialog
  labelledBy={titleId}
  dialogClass="viewer"
  {onclose}
  onEscape={() => {
    if (!cropping) return false
    cropping = false
    return true
  }}
>
  <h2 id={titleId} class="title">
    {t('photos.viewer')}{#if ids.length > 1}<span class="position">{t('photos.position', { n: index + 1, total: ids.length })}</span>{/if}
  </h2>
  {#if cropping && photo}
    <PhotoCrop {photo} ondone={cropped} oncancel={() => (cropping = false)} />
  {:else}
    <div
      bind:this={stage}
      class="stage"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      role="presentation"
    >
      {#if url}
        <img
          src={url}
          alt=""
          draggable="false"
          style:transform="translate({view.x}px, {view.y}px) scale({view.scale})"
          onload={(e) => {
            const img = e.currentTarget as HTMLImageElement
            natural = { width: img.naturalWidth, height: img.naturalHeight }
          }}
        />
      {/if}
    </div>
    <div class="actions">
      {#if ids.length > 1}
        <button type="button" class="icon" aria-label={t('photos.previous')} disabled={index === 0} onclick={() => go(-1)}><Icon name="previous" /></button>
      {/if}
      <span class="grow"></span>
      {#if oncover && index > 0}
        <button type="button" class="tonal" onclick={() => oncover(currentId)}><Icon name="star" size={20} />{t('photos.makeCover')}</button>
      {/if}
      {#if oncrop}
        <button type="button" class="tonal" disabled={!photo} onclick={() => (cropping = true)}><Icon name="crop" size={20} />{t('photos.crop')}</button>
      {/if}
      {#if onremove}
        <button type="button" class="icon" aria-label={t('photos.remove')} onclick={remove}><Icon name="trash" /></button>
      {/if}
      <span class="grow"></span>
      {#if ids.length > 1}
        <button type="button" class="icon" aria-label={t('photos.next')} disabled={index === ids.length - 1} onclick={() => go(1)}><Icon name="chevron" /></button>
      {/if}
    </div>
  {/if}
  <button type="button" class="icon close" aria-label={t('rack.close')} onclick={onclose}><Icon name="close" /></button>
</ModalDialog>

<style>
  /* Outranks the dialog card style of ModalDialog. */
  :global(.layer .dialog.viewer) {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    max-width: none;
    max-height: none;
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
    border-radius: 0;
    background: #000;
    color: #fff;
    overflow: hidden;
  }

  .title {
    margin: 0;
    padding: 0.9rem 4rem 0.5rem 1rem;
    font-size: 1rem;
    font-weight: 650;
  }

  .position {
    margin-left: 0.75rem;
    font-weight: 400;
    opacity: 0.8;
  }

  .stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }

  /* The image box fills the stage; zoom and pan move it around the stage center. */
  .stage img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    transform-origin: center;
    will-change: transform;
    -webkit-user-drag: none;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem;
  }

  .actions .tonal {
    padding: 0 0.9rem;
    white-space: nowrap;
  }

  .actions button.icon,
  .close {
    color: #fff;
  }

  .close {
    position: absolute;
    top: env(safe-area-inset-top);
    right: 0.25rem;
  }
</style>
