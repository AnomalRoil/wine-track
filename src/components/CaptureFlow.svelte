<script module lang="ts">
  /** What the last capture added, kept for the session. */
  let lastMode: 'cellar' | 'tasted' = 'cellar'
</script>

<script lang="ts">
  import { cleanAging, NO_AGING } from '../lib/aging'
  import { untrack } from 'svelte'
  import { wineKey } from '../lib/csvImport'
  import { inputStarted } from '../lib/captureInput'
  import { emptyDraft, extractFromLabel, mergeExtraction, type FailureKind, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { labelBase64 } from '../lib/photo'
  import { PhotoDraft } from '../lib/photoDraft.svelte'
  import { appendPhotos, MAX_PHOTOS } from '../lib/photos'
  import { useOverlay } from '../lib/overlay.svelte'
  import { alignTexts } from '../lib/photoText'
  import { hasApiKey, settings } from '../lib/settings.svelte'
  import { today } from '../lib/due'
  import { failureText, wineLabel } from '../lib/labels'
  import { applyLwin, confidentMatch, displayName, duplicateOf, lwinFields, type LwinWine } from '../lib/lwin'
  import { matchLwin } from '../lib/lwinData.svelte'
  import { addTastedWine, addToWine, addWine, saveTasting, sortedCellars, store, storeGeneration } from '../lib/store.svelte'
  import { transcribeWine } from '../lib/transcribe'
  import { emptySheet, tastingSave } from '../lib/tasting'
  import type { Aging, Photo, Wine } from '../lib/types'
  import AgingFields from './AgingFields.svelte'
  import BottleGlyph from './BottleGlyph.svelte'
  import WineForm from './WineForm.svelte'
  import Icon from './Icon.svelte'
  import NeedsKey from './NeedsKey.svelte'
  import PhotoEdit from './PhotoEdit.svelte'
  import Spinner from './Spinner.svelte'
  import StockFields from './StockFields.svelte'
  import TastingFields from './TastingFields.svelte'

  let {
    onsaved,
    photo = null,
    intoCellar = null,
    oncancel,
  }: {
    onsaved: (wine: Wine) => void
    /** A photo already taken: extraction starts right away. */
    photo?: File | null
    /** Skips the start screen and adds the bottles, one by default, to this cellar. */
    intoCellar?: string | null
    /** Called on cancel instead of returning to the start screen. */
    oncancel?: () => void
  } = $props()

  let step = $state<'idle' | 'extracting' | 'form'>(untrack(() => (intoCellar ? 'form' : 'idle')))
  let draft = $state<WineDraft>(emptyDraft())
  /** Fields the user or an applied LWIN match set, which a label read keeps. */
  const touched = new Set<keyof WineDraft>()
  let aging = $state<Aging>({ ...NO_AGING })
  const photos = new PhotoDraft()
  /** Object URL of the cover, shown large while the label is read and atop the form. */
  let coverUrl = $state<string | null>(null)
  let extractError = $state<{ kind: FailureKind; detail?: string } | null>(null)
  /** The photos, by id, the last successful label read saw; another photo offers a new read. */
  let readPhotos = $state<string | null>(null)
  const labelRead = $derived(readPhotos === photos.ids.join(' '))
  /** A label read started from the form, which stays mounted meanwhile. */
  let reading = $state(false)
  /**
   * The camera is open for the back label: the read of the front alone stops, so its result
   * cannot close this screen, and its input, before the back label arrives.
   */
  let awaitingBack = $state(false)
  let photoFailed = $state(false)
  const cellars = $derived(sortedCellars())
  let mode = $state(untrack(() => (intoCellar ? 'cellar' : lastMode)))
  let quantity = $state(1)
  let cellarId = $state(untrack(() => intoCellar ?? sortedCellars()[0].id))
  let unitPrice = $state<number | null>(null)
  let place = $state('')
  let tastingDate = $state(today())
  let rating = $state(3.5)
  let notes = $state('')
  let sheet = $state(emptySheet())
  let sheetPhotos = $state<Record<string, Photo>>({})
  /** Sheet photos still being resized, which every save waits for. */
  let processing = $state(0)
  let tastingFields = $state<TastingFields>()
  // generation drops a pending extraction; session also drops the navigation after a save.
  let generation = 0
  let session = 0
  /** Stops the label read in flight, so a dropped one costs no more tokens. */
  let reader: AbortController | null = null

  function dropRead() {
    generation++
    reader?.abort()
    reader = null
  }
  let saving = $state(false)
  /** A save, restore, or label read is in flight; each waits for the other. */
  const pending = $derived(saving || reading || store.restoring || processing > 0)
  /** Photos taken here are still being resized: saving waits until they are in place. */
  const preparing = $derived(photos.processing > 0)
  /** A database wine the label looks like, offered until applied or ignored. */
  let lwinMatch = $state.raw<LwinWine | null>(null)
  /** A wine of the collection the draft repeats, shown instead of saving. */
  let duplicate = $state.raw<Wine | null>(null)
  /** Photos taken here that adding to the duplicate would leave out, counting those being resized. */
  const unfit = $derived.by(() => {
    if (!duplicate) return 0
    const resizing = Array.from({ length: photos.processing }, (_, i) => `resizing:${i}`)
    return appendPhotos(duplicate.photoIds, [...photos.ids, ...resizing]).dropped.length
  })
  /** The duplicate the user chose to save past. */
  let allowedDuplicateId: string | null = null
  let form = $state<WineForm>()

  // A duplicate found for another name, producer, vintage, size, site or code no longer applies.
  const identity = $derived(`${wineKey(draft)} ${draft.lwin} ${draft.site}`)
  $effect(() => {
    void identity
    untrack(() => (duplicate = null))
  })

  const started = $derived(
    step === 'extracting' ||
      photos.ids.length > 0 ||
      inputStarted({ draft, aging, quantity, unitPrice, place, tastingDate, rating, notes, sheet, sheetPhotos }, today()),
  )
  // Back leaves the photo or form step as Cancel does, asking first when that loses a draft.
  useOverlay(
    () => step !== 'idle',
    (canStay) => {
      if (canStay && started && !confirm(t('capture.discardConfirm'))) return false
      ;(oncancel ?? reset)()
    },
  )

  /** A restore ran while saving, so the wine was dropped. */
  let stale = $state(false)

  $effect(() => {
    const cover = photos.pending[photos.ids[0]]
    if (!cover) return
    const url = URL.createObjectURL(cover.blob)
    coverUrl = url
    return () => {
      URL.revokeObjectURL(url)
      if (coverUrl === url) coverUrl = null
    }
  })

  function reset() {
    photos.reset()
    draft = emptyDraft()
    touched.clear()
    aging = { ...NO_AGING }
    extractError = null
    readPhotos = null
    reading = false
    photoFailed = false
    lwinMatch = null
    duplicate = null
    allowedDuplicateId = null
    stale = false
    quantity = 1
    unitPrice = null
    place = ''
    tastingDate = today()
    rating = 3.5
    notes = ''
    sheet = emptySheet()
    sheetPhotos = {}
    dropRead()
    session++
    awaitingBack = false
    step = 'idle'
  }

  async function onPhotoPicked(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (file) await usePhoto(file)
  }

  async function usePhoto(file: File) {
    step = hasApiKey() ? 'extracting' : 'form'
    const current = session
    await photos.add(file)
    if (current !== session) return
    if (photos.ids.length === 0) {
      photos.dismiss()
      photoFailed = true
      step = 'form'
      return
    }
    if (step === 'extracting' && !awaitingBack) await extract()
  }

  untrack(() => photo && usePhoto(photo))

  function startBackLabel() {
    dropRead()
    awaitingBack = true
  }

  /** Reads the labels again with the back label, or with the front alone when none was taken. */
  async function addBackLabel(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    awaitingBack = false
    const current = session
    if (file) await photos.add(file)
    if (current === session && step === 'extracting') await extract()
  }

  // Leaving mid-extraction drops its result and the photos still being resized.
  $effect(() => () => {
    dropRead()
    session++
    photos.reset()
  })

  async function extract() {
    if (photos.ids.length === 0 || pending) return
    extractError = null
    if (step === 'form') {
      reading = true
    } else {
      step = 'extracting'
    }
    const gen = ++generation
    let images: string[]
    let read: string
    let sent: Photo[]
    try {
      await photos.settled()
      if (gen !== generation) return
      read = photos.ids.join(' ')
      sent = photos.added()
      images = await Promise.all(sent.map((p) => labelBase64(p.blob)))
    } catch (err) {
      if (gen !== generation) return
      reading = false
      extractError = { kind: 'error', detail: err instanceof Error ? err.message : String(err) }
      step = 'form'
      return
    }
    if (gen !== generation) return
    const controller = (reader = new AbortController())
    const known = sent.map((p) => p.text ?? '')
    const result = await extractFromLabel(settings, settings.model, images, controller.signal, known)
    if (reader === controller) reader = null
    if (gen !== generation) return
    reading = false
    if (result.ok) {
      const kept = new Set([...touched, ...(form?.typedFields() ?? [])])
      draft = mergeExtraction($state.snapshot(draft), result.data, kept)
      photos.fillTexts(alignTexts(sent.map((p) => p.id), result.data.texts) ?? {})
      readPhotos = read
    } else {
      extractError = result
    }
    step = 'form'
    if (result.ok && !draft.lwin) await suggestMatch(gen)
  }

  async function suggestMatch(gen: number) {
    const [results] = await matchLwin([draft], 2)
    if (gen === generation) lwinMatch = confidentMatch(results)
  }

  function applyMatch() {
    draft = applyLwin($state.snapshot(draft), lwinMatch!)
    for (const field of lwinFields(lwinMatch!)) touched.add(field)
    lwinMatch = null
  }

  function setMode(value: 'cellar' | 'tasted') {
    mode = lastMode = value
  }

  /** The tasting the form describes, for wine `wineId`; commits the person being typed first. */
  function tasting(wineId: string) {
    tastingFields?.commit()
    return tastingSave(
      { id: crypto.randomUUID(), wineId, date: tastingDate, rating, notes },
      $state.snapshot(sheet),
      $state.snapshot(sheetPhotos),
    )
  }

  function saveAsNew() {
    if (pending || preparing || !form!.validate()) return
    allowedDuplicateId = duplicate!.id
    save()
  }

  /** The photos taken, once resized; an unreadable one is left out. */
  async function takenPhotos() {
    await photos.settled()
    return photos.added()
  }

  // Sends only the duplicate's id: the store appends the photos and adds the bottles to the
  // wine as it is when the write runs, so edits or a deletion made meanwhile are kept.
  async function addToDuplicate() {
    if (pending || preparing || !form!.validate()) return
    const { id } = duplicate!
    const warned = unfit
    const since = storeGeneration()
    const tasted = mode === 'tasted' ? tasting(id) : null
    const stock = { quantity, cellarId, unitPrice: unitPrice ?? null, place: place.trim() }
    const additions =
      !tasted && stock.quantity > 0
        ? [{ id: crypto.randomUUID(), wineId: id, date: today(), kind: 'add' as const, ...stock, toCellarId: null, note: '' }]
        : []
    saving = true
    const current = session
    let wine: Wine | null
    let dropped = 0
    try {
      const added = await addToWine(id, await takenPhotos(), $state.snapshot(draft), additions, since)
      wine = added?.wine ?? null
      dropped = added?.dropped ?? 0
      // A retry after a failed tasting finds the photos, code and site already written, so addToWine writes nothing again.
      if (wine && tasted && !(await saveTasting(tasted.tasting, { since, added: tasted.added }).catch(() => false))) wine = null
    } finally {
      saving = false
    }
    if (wine) void transcribeWine(wine.id)
    if (current !== session) return
    stale = !wine
    if (!wine) {
      // A write queued meanwhile may have given the duplicate another code or site: offer the wine that matches now.
      duplicate = duplicateOf($state.snapshot(draft), store.wines) ?? null
      return
    }
    // The wine filled up after the warning, e.g. from another window.
    if (dropped > warned) alert(t('photos.notAdded', { n: dropped, max: MAX_PHOTOS }))
    reset()
    onsaved(wine)
  }

  function skipExtraction() {
    dropRead()
    awaitingBack = false
    step = 'form'
  }

  async function save() {
    if (pending || preparing) return
    const existing = duplicateOf($state.snapshot(draft), store.wines)
    if (existing && existing.id !== allowedDuplicateId) {
      duplicate = existing
      return
    }
    duplicate = null
    saving = true
    try {
      await write()
    } finally {
      saving = false
    }
  }

  // Reads every input before the first await, so edits made while it writes stay out of the saved wine.
  async function write() {
    const current = session
    const since = storeGeneration()
    const fields = { ...$state.snapshot(draft), ...cleanAging($state.snapshot(aging)) }
    const stock = { quantity, cellarId, unitPrice: unitPrice ?? null, place: place.trim() }
    const id = crypto.randomUUID()
    const tasted = mode === 'tasted' ? tasting(id) : null
    const taken = await takenPhotos()
    const wine: Wine = {
      id,
      ...fields,
      wished: false,
      value: null,
      valueHistory: [],
      photoIds: taken.map((p) => p.id),
      drinkBy: null,
      tasteAgainOn: null,
      createdAt: Date.now(),
    }
    const additions =
      stock.quantity > 0
        ? [{ id: crypto.randomUUID(), wineId: id, date: today(), kind: 'add' as const, ...stock, toCellarId: null, note: '' }]
        : []
    const saved = tasted
      ? await addTastedWine(wine, tasted.tasting, [...taken, ...tasted.added], since)
      : await addWine(wine, taken, additions, since)
    // Photos saved without a label read, e.g. skipped, are read in the background.
    if (saved) void transcribeWine(id)
    // Left while writing: the wine is kept, the caller no longer expects it.
    if (current !== session) return
    stale = !saved
    if (!saved) return
    reset()
    onsaved(wine)
  }
</script>

{#if step === 'idle'}
  <div class="start">
    <BottleGlyph color="red" size={96} />
    <h1>{t('nav.addBottle')}</h1>
    <label class="button primary capture">
      <Icon name="camera" size={24} />{t('capture.take')}
      <input type="file" accept="image/*" capture="environment" onchange={onPhotoPicked} />
    </label>
    <label class="button capture">
      <Icon name="image" size={24} />{t('capture.gallery')}
      <input type="file" accept="image/*" onchange={onPhotoPicked} />
    </label>
    <button class="link" onclick={() => (step = 'form')}>{t('capture.manual')}</button>
  </div>
{:else if step === 'extracting'}
  <div class="start">
    {#if coverUrl}<img class="preview" src={coverUrl} alt="" />{/if}
    {#if awaitingBack}
      <button class="primary" onclick={() => ((awaitingBack = false), extract())}><Icon name="sparkle" size={20} />{t('capture.readLabel')}</button>
    {:else}
      <p class="pulse">{t('capture.extracting')}</p>
    {/if}
    <label class="button">
      <Icon name="camera" size={20} />{t('photos.addBackLabel')}
      <input type="file" accept="image/*" capture="environment" disabled={photos.full} onclick={startBackLabel} onchange={addBackLabel} oncancel={addBackLabel} />
    </label>
    <!-- This step has no remove control, so the message only states the limit. -->
    {#if photos.full}<p class="muted">{t('photos.limit', { n: MAX_PHOTOS })}</p>{/if}
    <button class="link" onclick={skipExtraction}>{t('capture.skip')}</button>
    {#if oncancel}<button class="link" onclick={oncancel}>{t('form.cancel')}</button>{/if}
  </div>
{:else}
  {#if photoFailed}<p class="error card">{t('capture.photoFailed')}</p>{/if}
  {#if stale}<p class="error card">{t('form.stale')}</p>{/if}
  {#if extractError}
    <p class="error card">
      {failureText(extractError.kind, extractError.detail)}
      {#if photos.ids.length > 0 && hasApiKey()}
        <button class="link" onclick={extract}>{t('extract.retry')}</button>
      {/if}
    </p>
  {/if}
  {#if lwinMatch}
    <div class="card match">
      <p class="row"><Icon name="sparkle" />{t('lwin.matches', { name: displayName(lwinMatch) })}</p>
      <div class="row">
        <button class="primary" onclick={applyMatch}>{t('lwin.apply')}</button>
        <button class="link" onclick={() => (lwinMatch = null)}>{t('lwin.ignore')}</button>
      </div>
    </div>
  {/if}
  <WineForm bind:this={form} bind:draft {touched} title={t('form.newWine')} photoUrl={coverUrl} saving={saving || store.restoring} busy={reading} saveBlocked={processing > 0} {preparing} photoTexts={() => photos.texts()} onsave={save} oncancel={oncancel ?? reset}>
    {#snippet photoNote()}
      <PhotoEdit {photos} />
      {@const readable = photos.ids.length > 0 && !labelRead && !extractError}
      {#if readable}
        <div class="read-label" class:pulse={reading}>
          <NeedsKey
            label={reading ? t('capture.extracting') : t('capture.readLabel')}
            icon="sparkle"
            disabled={pending}
            onclick={extract}
          />
        </div>
      {/if}
    {/snippet}
    {#snippet extra()}
      {#if !intoCellar}
        <span class="mode-label" id="capture-mode">{t('capture.mode')}</span>
        <div class="connected mode" role="group" aria-labelledby="capture-mode">
          {#each [['cellar', t('capture.toCellar')], ['tasted', t('capture.tasted')]] as const as [value, text] (value)}
            <button type="button" class={mode === value ? 'primary' : 'tonal'} aria-pressed={mode === value} onclick={() => setMode(value)}>
              {text}
            </button>
          {/each}
        </div>
      {/if}
      {#if mode === 'cellar'}
        <StockFields
          bind:quantity
          bind:unitPrice
          bind:place
          bind:cellarId
          min={intoCellar ? 1 : 0}
          required={Boolean(intoCellar)}
          showPurchase
          showCellar={!intoCellar && quantity > 0 && cellars.length > 1}
          {cellars}
        />
      {:else}
        <p class="muted hint">{t('capture.tastedHint')}</p>
      {/if}
      <!-- Stays mounted while a sheet photo is resized, so switching back to the cellar does not lose it. -->
      {#if mode === 'tasted' || processing > 0}
        <div hidden={mode !== 'tasted'}>
          <TastingFields
            bind:this={tastingFields}
            bind:date={tastingDate}
            bind:rating
            bind:notes
            bind:sheet
            bind:pending={sheetPhotos}
            bind:processing
            color={draft.color}
          />
        </div>
      {/if}
      <details class="aging">
        <summary>{t('aging.title')}</summary>
        <AgingFields bind:aging wine={draft} busy={reading} photoTexts={() => photos.texts()} />
      </details>
      {#if duplicate}
        <div class="card duplicate">
          <p>{t('dup.found', { name: wineLabel(duplicate) })}</p>
          {#if unfit > 0}<p>{t('photos.wontFit', { n: unfit, max: MAX_PHOTOS })}</p>{/if}
          <div class="row wrap">
            <button type="button" class="primary" disabled={pending || preparing} onclick={addToDuplicate}>
              {#if preparing}<Spinner label={t('form.preparingPhoto')} />{/if}{mode === 'tasted' ? t('dup.addTasting') : intoCellar || quantity > 0 ? t('dup.addTo') : t('dup.open')}
            </button>
            <button type="button" disabled={pending || preparing} onclick={saveAsNew}>
              {#if preparing}<Spinner label={t('form.preparingPhoto')} />{/if}{t('dup.saveNew')}
            </button>
          </div>
        </div>
      {/if}
    {/snippet}
  </WineForm>
{/if}

<style>
  .mode-label {
    display: block;
    margin: 1rem 0.25rem 0.4rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--on-surface-variant);
  }

  .mode > button {
    flex: 1;
    padding: 0 0.75rem;
  }

  .hint {
    margin: 0.75rem 0.25rem 0;
  }

  .aging {
    margin-top: 1rem;
  }

  .read-label {
    margin-top: 0.75rem;
    text-align: center;
  }

  .read-label :global(p) {
    justify-content: center;
  }

  .match {
    margin-bottom: 0.5rem;
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
  }

  .match p.row {
    align-items: flex-start;
  }

  .match .link {
    color: var(--on-tertiary-container);
  }

  .match p,
  .duplicate p {
    margin: 0 0 0.5rem;
  }

  .duplicate {
    margin-top: 1rem;
    background: var(--primary-container);
    color: var(--on-primary-container);
  }

  .aging summary {
    margin: 0 0.25rem;
    font-weight: 650;
    cursor: pointer;
  }

  .start {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    align-items: stretch;
    margin-top: 8vh;
    text-align: center;
  }

  .start > :global(svg) {
    align-self: center;
  }

  .start h1 {
    margin: 0.5rem 0 1rem;
  }

  .capture {
    min-height: 56px;
  }

  .preview {
    max-height: 40vh;
    object-fit: contain;
    border-radius: 10px;
  }

  .error.card {
    margin: 0 0 0.5rem;
    background: color-mix(in srgb, var(--error) 12%, var(--surface));
  }
</style>
