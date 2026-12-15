<!--
@component Full-screen photo viewer: pinch or double-tap to zoom, drag to pan, swipe or arrows
between photos, and, when the caller allows them, add, replace, make cover, crop, remove and edit the text read on the photo.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { pickedFile } from '../lib/fileInput'
  import { t } from '../lib/i18n.svelte'
  import { MAX_PHOTOS } from '../lib/photos'
  import { photoTextRevision } from '../lib/store.svelte'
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
    ontext,
    onadd,
    onreplace,
    pickDisabled = false,
  }: {
    ids: string[]
    start?: number
    load: (id: string) => Promise<Photo | undefined>
    onclose: () => void
    onremove?: (id: string) => void
    oncover?: (id: string) => void
    /** Saves `photo`, the recropped `id`; the viewer shows it once `ids` holds it, and keeps the crop open on false. */
    oncrop?: (id: string, photo: Photo) => unknown
    /** Saves the text edited for photo `id`; shows the text panel, and an error when it gives false. */
    ontext?: (id: string, text: string) => Promise<boolean> | boolean
    /** Saves `file` as a new photo and gives its id, or null when it could not. */
    onadd?: (file: File) => Promise<string | null>
    /** Saves `file` in place of photo `id` and gives the new photo's id, or null when it could not. */
    onreplace?: (id: string, file: File) => Promise<string | null>
    /** Disables adding and replacing, e.g. while a backup is restored. */
    pickDisabled?: boolean
  } = $props()

  const titleId = `viewer-${crypto.randomUUID()}`
  /** The photo shown, followed across reorders and crops. */
  let currentId = $state(untrack(() => ids[Math.min(start, ids.length - 1)]))
  const index = $derived(Math.max(0, ids.indexOf(currentId)))
  let photo = $state.raw<Photo | null>(null)
  let url = $state<string | null>(null)
  let natural = { width: 0, height: 0 }
  let view = $state<View>(UNZOOMED)
  /** The photo the crop editor opened on. */
  let cropping = $state<string | null>(null)
  let stage = $state<HTMLElement>()
  /** The stage size and the image shown whole in it, read when a gesture starts. */
  let box = { width: 0, height: 0 }
  let fitted = { width: 0, height: 0 }
  let innerWidth = $state(0)
  let innerHeight = $state(0)
  /** The text panel is open; stays so from one photo to the next. */
  let textOpen = $state(false)
  let text = $state('')
  let textFailed = $state(false)
  /** Texts whose save failed, by photo id: shown again, with the error, on their photo. */
  const unsaved: Record<string, string> = {}
  let saving: { id: string; text: string; done: Promise<boolean> } | null = null
  /** The photo whose crop is being saved: the crop carries its text. */
  let replacing: string | null = null
  /** A picked file being saved, which holds the viewer on its photo, and the error of the last one. */
  let picking = $state(false)
  let pickFailed = $state<'add' | 'replace' | null>(null)
  const full = $derived(ids.length >= MAX_PHOTOS)

  // A turned phone resizes the stage: a pan made for the old size could leave the image off screen.
  $effect(() => {
    void [innerWidth, innerHeight]
    untrack(() => {
      if (!stage || view.scale === 1) return
      measure()
      view = clampView(view, fitted, box)
    })
  })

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
      // Leaving a photo by swipe, arrow or removal fires no change on its textarea.
      void saveText()
      view = UNZOOMED
      cropping = null
      photo = null
      url = null
      text = ''
      textFailed = false
      pickFailed = null
    })
    // Untracked: a form changing its unsaved photos, e.g. their text, must not reload the one shown.
    untrack(() => load(id))
      .then((p) => {
        if (cancelled || !p) return
        photo = p
        text = unsaved[id] ?? p.text ?? ''
        textFailed = id in unsaved
        created = URL.createObjectURL(p.blob)
        url = created
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  })

  // A text saved elsewhere, e.g. by the background transcription, shows unless another is typed.
  let revision = untrack(photoTextRevision)
  $effect(() => {
    if (photoTextRevision() === revision) return
    revision = photoTextRevision()
    const id = untrack(() => currentId)
    untrack(() => load(id))
      .then((p) => {
        if (!p || photo?.id !== id || p.text === photo.text) return
        if (text === (photo.text ?? '') && !(id in unsaved)) text = p.text ?? ''
        photo = { ...photo, text: p.text }
      })
      .catch(() => {})
  })

  function go(step: number) {
    if (picking) return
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

  function measure() {
    const rect = stage!.getBoundingClientRect()
    box = { width: rect.width, height: rect.height }
    fitted = fitSize(natural, box)
  }

  function begin(pinched: boolean) {
    measure()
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

  // Closed by Back or by the caller: the text is saved, though a failure can no longer show.
  $effect(() => () => void saveAll())

  /** Saves `typed` for photo `id`, once however many times it is asked while the save runs; true once `id` left `ids`. */
  function saveFor(id: string, typed: string): Promise<boolean> {
    if (saving?.id === id && saving.text === typed) return saving.done
    const done: Promise<boolean> = Promise.resolve()
      .then(() => ontext!(id, typed))
      .catch(() => false)
      .then((ok) => {
        if (saving?.done === done) saving = null
        // Removed or cropped meanwhile: retrying could only keep the viewer from closing.
        if (!ids.includes(id)) {
          delete unsaved[id]
          return true
        }
        if (ok) delete unsaved[id]
        else unsaved[id] = typed
        if (photo?.id !== id) return ok
        if (ok) photo = { ...photo, text: typed }
        textFailed = !ok
        return ok
      })
    saving = { id, text: typed, done }
    return done
  }

  /** Saves the text typed on the photo shown; true when nothing is left to save. */
  function saveText(): Promise<boolean> {
    if (!ontext || !photo || text === (photo.text ?? '') || photo.id === replacing) return Promise.resolve(true)
    return saveFor(photo.id, text)
  }

  /** Saves the text shown and retries those that failed; the id of one still failing, else null. */
  async function saveAll(): Promise<string | null> {
    await saveText()
    for (const id of Object.keys(unsaved)) if (!ids.includes(id)) delete unsaved[id]
    const results = await Promise.all(Object.entries(unsaved).map(async ([id, typed]) => ((await saveFor(id, typed)) ? null : id)))
    return results.find((id) => id !== null) ?? null
  }

  /** Closes once the texts are saved; on a failure, stays on its photo with the error, unless that was already shown. */
  async function close() {
    const warned = textFailed
    const failed = await saveAll()
    if (!failed || warned) return onclose()
    textOpen = true
    if (failed !== currentId) currentId = failed
  }

  function onkeydown(e: KeyboardEvent) {
    if (cropping || (e.target instanceof HTMLElement && e.target.closest('textarea'))) return
    if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
  }

  function remove() {
    onremove?.(currentId)
  }

  /** Saves the file picked to add or replace a photo, and shows the photo it gives. */
  async function pick(e: Event, kind: 'add' | 'replace') {
    const file = pickedFile(e)
    if (!file) return
    const id = currentId
    // The text typed is saved first: a failed replace must keep it, a done one drops it with the photo.
    void saveText()
    picking = true
    pickFailed = null
    try {
      const added = await (kind === 'add' ? onadd!(file) : onreplace!(id, file)).catch(() => null)
      // An add the wine filled up for meanwhile is no failure: the limit notice tells why.
      if (added === null) pickFailed = kind === 'add' && full ? null : kind
      else if (ids.includes(added)) currentId = added
    } finally {
      picking = false
    }
  }

  async function cropped(next: Photo) {
    const id = cropping
    if (!id) return
    // The crop editor got the photo as it was when opened; the text shown, saved or not, is newer.
    // The crop replaces the photo, so it carries the text, which retries on the old id would lose.
    if (photo?.id === id) {
      const shown = text === (photo.text ?? '') ? photo.text : text
      if (shown !== undefined) next = { ...next, text: shown }
    }
    replacing = id
    try {
      if ((await oncrop?.(id, next)) === false) return
    } finally {
      replacing = null
    }
    delete unsaved[id]
    if (photo?.id === id) photo = { ...photo, text: next.text }
    if (ids.includes(next.id)) currentId = next.id
    cropping = null
  }
</script>

<svelte:window {onkeydown} bind:innerWidth bind:innerHeight />

<ModalDialog
  labelledBy={titleId}
  dialogClass="viewer"
  {onclose}
  onEscape={() => {
    if (cropping) cropping = null
    else void close()
    return true
  }}
>
  <h2 id={titleId} class="title">
    {t('photos.viewer')}{#if ids.length > 1}<span class="position">{t('photos.position', { n: index + 1, total: ids.length })}</span>{/if}
  </h2>
  {#if cropping && photo}
    <PhotoCrop {photo} ondone={cropped} oncancel={() => (cropping = null)} />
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
        <button type="button" class="icon" aria-label={t('photos.previous')} disabled={picking || index === 0} onclick={() => go(-1)}><Icon name="previous" /></button>
      {/if}
      <div class="tools">
        {#if oncover && index > 0}
          <button type="button" class="tonal" disabled={picking} onclick={() => oncover(currentId)}><Icon name="star" size={20} />{t('photos.makeCover')}</button>
        {/if}
        {#if onadd}
          <label class="button tonal">
            <Icon name="camera" size={20} />{t('photos.take')}
            <input type="file" accept="image/*" capture="environment" aria-label={t('form.takePhoto')} disabled={full || picking || pickDisabled} onchange={(e) => pick(e, 'add')} />
          </label>
          <label class="button tonal">
            <Icon name="image" size={20} />{t('photos.add')}
            <input type="file" accept="image/*" aria-label={t('form.addPhoto')} disabled={full || picking || pickDisabled} onchange={(e) => pick(e, 'add')} />
          </label>
        {/if}
        {#if oncrop}
          <button type="button" class="tonal" disabled={!photo || picking} onclick={() => (cropping = currentId)}><Icon name="crop" size={20} />{t('photos.crop')}</button>
        {/if}
        {#if onreplace}
          <label class="button tonal">
            <Icon name="move" size={20} />{t('photos.replace')}
            <input type="file" accept="image/*" disabled={picking || pickDisabled} onchange={(e) => pick(e, 'replace')} />
          </label>
        {/if}
        {#if onremove}
          <button type="button" class="icon" aria-label={t('photos.remove')} disabled={picking} onclick={remove}><Icon name="trash" /></button>
        {/if}
      </div>
      {#if ids.length > 1}
        <button type="button" class="icon" aria-label={t('photos.next')} disabled={picking || index === ids.length - 1} onclick={() => go(1)}><Icon name="chevron" /></button>
      {/if}
    </div>
    {#if picking}<p class="note" role="status">{t('form.preparingPhoto')}</p>{/if}
    {#if pickFailed}<p class="note failed" role="alert">{t(pickFailed === 'add' ? 'photos.addFailed' : 'photos.replaceFailed')}</p>{/if}
    {#if onadd && full}<p class="note">{t('photos.full', { n: MAX_PHOTOS })}</p>{/if}
    {#if ontext && photo}
      <details class="text" bind:open={textOpen}>
        <summary>{t('photos.text')}</summary>
        <textarea
          bind:value={text}
          aria-label={t('photos.text')}
          rows="5"
          readonly={picking}
          placeholder={photo.text === undefined ? t('photos.textUnread') : t('photos.textNone')}
          onchange={saveText}
        ></textarea>
        {#if textFailed}<p class="failed" role="alert">{t('photos.textFailed')}</p>{/if}
      </details>
    {/if}
  {/if}
  <button type="button" class="icon close" aria-label={t('rack.close')} onclick={close}><Icon name="close" /></button>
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
    gap: 0.25rem;
    padding: 0.5rem 0.25rem;
    container-type: inline-size;
  }

  /* Wraps between Previous and Next, which stay at the sides. */
  .tools {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    justify-content: center;
    gap: 0.25rem;
  }

  .actions .tonal {
    padding: 0 0.9rem;
    white-space: nowrap;
  }

  /* On a phone the labels go under their icons, so more actions fit on a row. */
  @container (max-width: 30rem) {
    .actions .tonal {
      flex-direction: column;
      gap: 0.1rem;
      min-width: 3.5rem;
      padding: 0.25rem;
      font-size: 0.7rem;
      line-height: 1.1;
      white-space: normal;
      text-align: center;
    }
  }

  .note,
  .note.failed {
    margin: 0 1rem 0.5rem;
    text-align: center;
    opacity: 0.85;
  }

  .text {
    padding: 0 1rem 0.75rem;
  }

  .text summary {
    min-height: 44px;
    display: flex;
    align-items: center;
    font-weight: 650;
    cursor: pointer;
  }

  .text textarea {
    width: 100%;
    max-height: 30vh;
    background: #1c1c1c;
    color: #fff;
    border-color: #555;
    font: inherit;
    white-space: pre-wrap;
  }

  .text textarea::placeholder {
    color: #aaa;
  }

  .failed {
    margin: 0.25rem 0 0;
    color: #ffb4ab;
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
