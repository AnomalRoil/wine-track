<script lang="ts">
  import { cleanAging, NO_AGING } from '../lib/aging'
  import { untrack } from 'svelte'
  import { wineKey } from '../lib/csvImport'
  import { emptyDraft, extractFromLabel, mergeExtraction, type FailureKind, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { blobToBase64, makeThumb, processPhoto } from '../lib/photo'
  import { hasApiKey, settings } from '../lib/settings.svelte'
  import { today } from '../lib/due'
  import { cellarName, wineLabel } from '../lib/labels'
  import { applyLwin, confidentMatch, displayName, duplicateOf, lwinFields, type LwinWine } from '../lib/lwin'
  import { matchLwin } from '../lib/lwinData.svelte'
  import { addToWine, addWine, sortedCellars, store, storeGeneration } from '../lib/store.svelte'
  import type { Aging, Photo, Wine } from '../lib/types'
  import AgingFields from './AgingFields.svelte'
  import BottleGlyph from './BottleGlyph.svelte'
  import WineForm from './WineForm.svelte'
  import Icon from './Icon.svelte'
  import NeedsKey from './NeedsKey.svelte'
  import PriceInput from './PriceInput.svelte'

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
  let photoBlob = $state<Blob | null>(null)
  let photoUrl = $state<string | null>(null)
  let extractError = $state<{ kind: FailureKind; detail?: string } | null>(null)
  let labelRead = $state(false)
  /** A label read started from the form, which stays mounted meanwhile. */
  let reading = $state(false)
  let photoFailed = $state(false)
  let quantity = $state(untrack(() => (intoCellar ? 1 : 0)))
  let cellarId = $state(untrack(() => intoCellar ?? sortedCellars()[0].id))
  let unitPrice = $state<number | null>(null)
  let place = $state('')
  // generation drops a pending extraction; session also drops a photo still being processed
  // and the navigation after a save.
  let generation = 0
  let session = 0
  /** The photo being resized, which a save waits for. */
  let photoTask: Promise<Blob> | null = null
  let saving = $state(false)
  /** A save or label read is in flight; each waits for the other. */
  const pending = $derived(saving || reading)
  /** A database wine the label looks like, offered until applied or ignored. */
  let lwinMatch = $state.raw<LwinWine | null>(null)
  /** A wine of the collection the draft repeats, shown instead of saving. */
  let duplicate = $state.raw<Wine | null>(null)
  /** The duplicate the user chose to save past. */
  let allowedDuplicateId: string | null = null
  let form = $state<WineForm>()

  // A duplicate found for another name, producer, vintage, size or code no longer applies.
  const identity = $derived(`${wineKey(draft)} ${draft.lwin}`)
  $effect(() => {
    void identity
    untrack(() => (duplicate = null))
  })

  /** A restore ran while saving, so the wine was dropped. */
  let stale = $state(false)

  function reset() {
    if (photoUrl) URL.revokeObjectURL(photoUrl)
    photoUrl = null
    photoBlob = null
    draft = emptyDraft()
    touched.clear()
    aging = { ...NO_AGING }
    extractError = null
    labelRead = false
    reading = false
    photoFailed = false
    lwinMatch = null
    duplicate = null
    allowedDuplicateId = null
    stale = false
    quantity = intoCellar ? 1 : 0
    unitPrice = null
    place = ''
    photoTask = null
    generation++
    session++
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
    const task = (photoTask = processPhoto(file))
    const blob = await task.catch(() => null)
    if (current !== session) return
    photoTask = null
    if (!blob) {
      photoFailed = true
      step = 'form'
      return
    }
    photoBlob = blob
    photoUrl = URL.createObjectURL(blob)
    if (step === 'extracting') await extract()
  }

  untrack(() => photo && usePhoto(photo))

  // Leaving mid-extraction drops its result and frees the preview.
  $effect(() => () => {
    generation++
    session++
    if (photoUrl) URL.revokeObjectURL(photoUrl)
  })

  async function extract() {
    if (!photoBlob || pending) return
    extractError = null
    if (step === 'form') {
      reading = true
    } else {
      step = 'extracting'
    }
    const gen = ++generation
    let image: string
    try {
      image = await blobToBase64(photoBlob)
    } catch (err) {
      if (gen !== generation) return
      reading = false
      extractError = { kind: 'error', detail: err instanceof Error ? err.message : String(err) }
      step = 'form'
      return
    }
    if (gen !== generation) return
    const result = await extractFromLabel(settings, settings.model, image)
    if (gen !== generation) return
    reading = false
    if (result.ok) {
      const kept = new Set([...touched, ...(form?.typedFields() ?? [])])
      draft = mergeExtraction($state.snapshot(draft), result.data, kept)
      labelRead = true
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

  function saveAsNew() {
    if (pending || !form!.validate()) return
    allowedDuplicateId = duplicate!.id
    save()
  }

  /** The photo taken, once resized; null when there is none. */
  async function takenPhoto(): Promise<Photo | null> {
    const blob = photoTask ? await photoTask.catch(() => null) : photoBlob
    return blob && { id: crypto.randomUUID(), blob, thumb: await makeThumb(blob) }
  }

  // Sends only the duplicate's id: the store applies the photo and bottles to the wine as
  // it is when the write runs, so edits or a deletion made meanwhile are kept.
  async function addToDuplicate() {
    if (pending || !form!.validate()) return
    const { id, photoId } = duplicate!
    const { lwin } = $state.snapshot(draft)
    const since = storeGeneration()
    const stock = { quantity, cellarId, unitPrice: unitPrice ?? null, place: place.trim() }
    const additions =
      stock.quantity > 0 ? [{ id: crypto.randomUUID(), wineId: id, date: today(), kind: 'add' as const, ...stock, toCellarId: null, note: '' }] : []
    saving = true
    const current = session
    let wine: Wine | null
    try {
      wine = await addToWine(id, photoId ? null : await takenPhoto(), lwin, additions, since)
    } finally {
      saving = false
    }
    if (current !== session) return
    stale = !wine
    if (!wine) {
      // A write queued meanwhile may have given the duplicate another code: offer the wine that matches now.
      duplicate = duplicateOf($state.snapshot(draft), store.wines) ?? null
      return
    }
    reset()
    onsaved(wine)
  }

  function skipExtraction() {
    generation++
    step = 'form'
  }

  async function save() {
    if (pending) return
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
    const photo = await takenPhoto()
    const wine: Wine = {
      id: crypto.randomUUID(),
      ...fields,
      wished: false,
      value: null,
      valueHistory: [],
      photoId: photo?.id ?? null,
      drinkBy: null,
      tasteAgainOn: null,
      createdAt: Date.now(),
    }
    const additions =
      stock.quantity > 0
        ? [{ id: crypto.randomUUID(), wineId: wine.id, date: today(), kind: 'add' as const, ...stock, toCellarId: null, note: '' }]
        : []
    const saved = await addWine(wine, photo, additions, since)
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
    {#if photoUrl}<img class="preview" src={photoUrl} alt="" />{/if}
    <p class="pulse">{t('capture.extracting')}</p>
    <button class="link" onclick={skipExtraction}>{t('capture.skip')}</button>
    {#if oncancel}<button class="link" onclick={oncancel}>{t('form.cancel')}</button>{/if}
  </div>
{:else}
  {#if photoFailed}<p class="error card">{t('capture.photoFailed')}</p>{/if}
  {#if stale}<p class="error card">{t('form.stale')}</p>{/if}
  {#if extractError}
    <p class="error card">
      {t(`extract.${extractError.kind}`, { detail: extractError.detail ?? '' })}
      {#if photoBlob && hasApiKey()}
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
  <WineForm bind:this={form} bind:draft {touched} title={t('form.newWine')} {photoUrl} {saving} busy={reading} onsave={save} oncancel={oncancel ?? reset}>
    {#snippet photoNote()}
      {@const readable = photoBlob && !labelRead && !extractError}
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
      {#if intoCellar}
        <div class="row">
          <div class="grow">
            <label for="qty">{t('stock.quantity')}</label>
            <input id="qty" type="number" inputmode="numeric" min="1" step="1" required bind:value={quantity} />
          </div>
          <div class="grow">
            <label for="price">{t('stock.unitPrice')}</label>
            <PriceInput id="price" bind:value={unitPrice} />
          </div>
        </div>
        <label for="place">{t('stock.place')}</label>
        <input id="place" type="text" bind:value={place} />
      {:else}
        <h2>{t('capture.addToCellar')}</h2>
        <div class="row">
          <div class="grow">
            <label for="qty">{t('stock.quantity')}</label>
            <input id="qty" type="number" inputmode="numeric" min="0" bind:value={quantity} />
          </div>
          <div class="grow">
            <label for="price">{t('stock.unitPrice')}</label>
            <PriceInput id="price" bind:value={unitPrice} />
          </div>
        </div>
        <label for="place">{t('stock.place')}</label>
        <input id="place" type="text" bind:value={place} />
        {#if quantity > 0 && sortedCellars().length > 1}
          <label for="cellar">{t('stock.cellar')}</label>
          <select id="cellar" bind:value={cellarId}>
            {#each sortedCellars() as c (c.id)}<option value={c.id}>{cellarName(c.id)}</option>{/each}
          </select>
        {/if}
      {/if}
      <details class="aging">
        <summary>{t('aging.title')}</summary>
        <AgingFields bind:aging wine={draft} busy={reading} />
      </details>
      {#if duplicate}
        <div class="card duplicate">
          <p>{t('dup.found', { name: wineLabel(duplicate) })}</p>
          <div class="row wrap">
            <button type="button" class="primary" disabled={pending} onclick={addToDuplicate}>
              {intoCellar || quantity > 0 ? t('dup.addTo') : t('dup.open')}
            </button>
            <button type="button" disabled={pending} onclick={saveAsNew}>{t('dup.saveNew')}</button>
          </div>
        </div>
      {/if}
    {/snippet}
  </WineForm>
{/if}

<style>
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

  .wrap {
    flex-wrap: wrap;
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

  .grow {
    flex: 1;
  }

  .pulse {
    animation: pulse 1.2s ease-in-out infinite;
  }

  .error.card {
    margin: 0 0 0.5rem;
    background: color-mix(in srgb, var(--error) 12%, var(--surface));
  }

  @keyframes pulse {
    50% {
      opacity: 0.4;
    }
  }
</style>
