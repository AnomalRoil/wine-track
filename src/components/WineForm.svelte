<script lang="ts">
  import type { Snippet } from 'svelte'
  import { canLookupGrapes, lookupGrapes, lookupKey, readGrapeLookup, type WineDraft } from '../lib/extract'
  import { designationSuggestions, distinctGrapes, distinctTags } from '../lib/filters'
  import { sourceHost } from '../lib/aging'
  import { sharesTotal } from '../lib/grapes'
  import { t } from '../lib/i18n.svelte'
  import type { PhotoTexts } from '../lib/photoText'
  import { failureText, sizeLabel } from '../lib/labels'
  import { applyLwin, displayName, lwinFields, type LwinWine, type Scored } from '../lib/lwin'
  import { findLwin, initLwin, lwinDesignations, searchLwin } from '../lib/lwinData.svelte'
  import { placeLine } from '../lib/place'
  import { settings } from '../lib/settings.svelte'
  import { store } from '../lib/store.svelte'
  import { BOTTLE_SIZES, WINE_COLORS } from '../lib/types'
  import ChipInput from './ChipInput.svelte'
  import NeedsKey from './NeedsKey.svelte'
  import Spinner from './Spinner.svelte'

  let {
    draft = $bindable(),
    touched = new Set(),
    title,
    photoUrl = null,
    onsave,
    oncancel,
    saving = false,
    busy = false,
    saveBlocked = false,
    preparing = false,
    photoNote,
    lookup,
    extra,
    photoTexts = async () => [],
  }: {
    draft: WineDraft
    /** Fields the user or an applied LWIN match set; the form adds to it. */
    touched?: Set<keyof WineDraft>
    title: string
    photoUrl?: string | null
    onsave: () => void
    oncancel: () => void
    /** Disables the form while the caller writes. */
    saving?: boolean
    /** Another request is filling the draft, so saving and the grape lookup wait for it, and a pending lookup answer is dropped. */
    busy?: boolean
    /** Disables only the Save button, for a wait that must not drop a grape lookup. */
    saveBlocked?: boolean
    /** A photo is being resized: Save waits for it, with a spinner. */
    preparing?: boolean
    /** Shown under the photo. */
    photoNote?: Snippet
    /**
     * An action rendered under the vintage, filling the fields below it. It gets `typed` to read the draft with typed chips,
     * `commitTyped` to commit them, and `dropLookup` to stop a pending grape lookup from changing the draft under its review.
     */
    lookup?: Snippet<[() => WineDraft, () => void, () => void]>
    /** Extra fields rendered above the actions. */
    extra?: Snippet
    /** The text read on the wine's photos, sent with the grape lookup. */
    photoTexts?: () => Promise<PhotoTexts>
  } = $props()

  let lookingUp = $state(false)
  let lookupNote = $state<string | null>(null)
  // The source only vouches for the blend it returned; hide it once that blend is edited.
  let lookupSource = $state<{ url: string; blend: string } | null>(null)
  const blend = $derived(JSON.stringify(draft.grapes.map((g) => [g, draft.grapeShares[g]])))
  const sourceUrl = $derived(lookupSource?.blend === blend ? lookupSource.url : null)
  const total = $derived(sharesTotal(draft.grapes, draft.grapeShares))
  let grapeInput: ChipInput
  let suggestions = $state.raw<Scored[]>([])
  let searches = 0

  // Unreadable, the copy shows as not installed; the next lookup reads it again.
  initLwin().catch(() => {})
  let knownDesignations = $state.raw<string[]>([])
  lwinDesignations().then((d) => (knownDesignations = d))

  function touch(...fields: (keyof WineDraft)[]) {
    for (const field of fields) touched.add(field)
  }

  async function suggest() {
    const query = `${draft.producer} ${draft.name}`.trim()
    const current = ++searches
    const found = query.length >= 3 ? await searchLwin(query, 6) : []
    if (current === searches) suggestions = found
  }

  async function pick(wine: LwinWine) {
    searches++
    suggestions = []
    const [replaced] = draft.lwin ? await findLwin([draft.lwin]) : [null]
    draft = applyLwin($state.snapshot(draft), wine, replaced)
    touch(...lwinFields(wine, replaced))
  }

  function place(wine: LwinWine): string {
    return placeLine({ appellation: wine.subRegion, region: wine.region, country: wine.country })
  }
  let tagInput: ChipInput

  const sizes = $derived(
    BOTTLE_SIZES.some((s) => s.cl === draft.sizeCl)
      ? BOTTLE_SIZES.map((s) => s.cl)
      : [...BOTTLE_SIZES.map((s) => s.cl as number), draft.sizeCl].sort((a, b) => a - b),
  )

  // A pending lookup is dropped when the wine it asks about or its grapes change meanwhile,
  // or when another request starts filling the draft or the caller starts saving it.
  let lookups = 0
  const asked = $derived(`${lookupKey(draft)}\n${blend}`)
  $effect(() => {
    void asked
    void busy
    void saving
    return dropLookup
  })

  function dropLookup() {
    lookups++
    lookingUp = false
  }

  async function doLookup() {
    lookingUp = true
    lookupNote = null
    lookupSource = null
    const current = lookups
    const sent = $state.snapshot(draft)
    const result = await lookupGrapes(settings, settings.model, sent, await photoTexts())
    if (current !== lookups) return
    lookingUp = false
    if (!result.ok) {
      lookupNote = failureText(result.kind, result.detail)
      return
    }
    const found = readGrapeLookup(result.data)
    if (result.data.confidence === 'unknown' || found.grapes.length === 0) {
      lookupNote = t('form.lookupUnknown')
      return
    }
    draft.grapes = found.grapes
    draft.grapeShares = found.grapeShares
    touch('grapes', 'grapeShares')
    lookupSource = found.sourceUrl ? { url: found.sourceUrl, blend } : null
    if (result.data.confidence === 'typical-blend') lookupNote = t('form.lookupTypical')
  }

  let form: HTMLFormElement

  /** The chip fields with text being typed, which a label read keeps. */
  export function typedFields(): (keyof WineDraft)[] {
    const fields: (keyof WineDraft)[] = []
    if (grapeInput.typing()) fields.push('grapes')
    if (tagInput.typing()) fields.push('tags')
    return fields
  }

  function typed(): WineDraft {
    return { ...$state.snapshot(draft), grapes: $state.snapshot(grapeInput.pending()), tags: $state.snapshot(tagInput.pending()) }
  }

  function commitTyped() {
    grapeInput.commit()
    tagInput.commit()
  }

  /** Commits the chips being typed and shows invalid fields; true when the draft can be saved. */
  export function validate(): boolean {
    commitTyped()
    return form.reportValidity()
  }

  function submit(e: SubmitEvent) {
    e.preventDefault()
    if (validate()) onsave()
  }
</script>

<form bind:this={form} onsubmit={submit}>
  <h1>{title}</h1>

  <fieldset disabled={saving}>
    {#if photoUrl}
      <img class="preview" src={photoUrl} alt="" />
    {/if}
    {@render photoNote?.()}

    <label for="name">{t('form.name')}</label>
    <input id="name" type="text" autocomplete="off" bind:value={draft.name} oninput={() => { touch('name'); suggest() }} />

    <label for="producer">{t('form.producer')}</label>
    <input id="producer" type="text" autocomplete="off" bind:value={draft.producer} oninput={() => { touch('producer'); suggest() }} />
    {#if suggestions.length > 0}
      <ul class="suggestions group" aria-label={t('lwin.suggestions')}>
        {#each suggestions as { wine } (wine.lwin)}
          <li>
            <button type="button" onclick={() => pick(wine)}>
              <span>{displayName(wine)}</span>
              <span class="muted">{place(wine)}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if draft.lwin}
      <p class="muted lwin">
        {t('lwin.code', { code: draft.lwin })}
        <button type="button" class="link" onclick={() => { draft.lwin = null; touch('lwin') }}>{t('lwin.unlink')}</button>
      </p>
    {/if}

    <label for="vintage">{t('form.vintage')}</label>
    <input
      id="vintage"
      type="number"
      inputmode="numeric"
      placeholder={t('form.nonVintage')}
      min="1800"
      max="2100"
      bind:value={draft.vintage}
      oninput={() => touch('vintage')}
    />
    {@render lookup?.(typed, commitTyped, dropLookup)}

    <label for="grape-input">{t('form.grapes')}</label>
    <ChipInput
      bind:this={grapeInput}
      bind:values={draft.grapes}
      bind:shares={draft.grapeShares}
      id="grape-input"
      onchange={() => touch('grapes', 'grapeShares')}
      placeholder={t('form.addGrape')}
      suggestions={distinctGrapes(store.wines)}
    />
    <NeedsKey
      label={lookingUp ? t('form.lookingUp') : t('form.lookupGrapes')}
      link
      disabled={lookingUp || busy || !canLookupGrapes(draft)}
      onclick={doLookup}
    />
    {#if total !== null && total !== 100}
      <p class="warn">{t('form.sharesTotal', { total: total.toLocaleString(settings.locale) })}</p>
    {/if}
    {#if lookupNote || sourceUrl}
      <p class="muted">
        {lookupNote ?? ''}
        {#if sourceUrl}
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">{t('form.lookupSource', { site: sourceHost(sourceUrl) ?? '' })}</a>
        {/if}
      </p>
    {/if}

    <label for="appellation">{t('form.appellation')}</label>
    <input id="appellation" type="text" bind:value={draft.appellation} oninput={() => touch('appellation')} />

    <label for="site">{t('form.site')}</label>
    <input id="site" type="text" bind:value={draft.site} oninput={() => touch('site')} />

    <label for="designation">{t('form.designation')}</label>
    <input id="designation" type="text" list="designation-list" bind:value={draft.designation} oninput={() => touch('designation')} />
    <datalist id="designation-list">
      {#each designationSuggestions(store.wines, knownDesignations) as d (d)}<option value={d}></option>{/each}
    </datalist>

    <label for="region">{t('form.region')}</label>
    <input id="region" type="text" bind:value={draft.region} oninput={() => touch('region')} />

    <label for="country">{t('form.country')}</label>
    <input id="country" type="text" bind:value={draft.country} oninput={() => touch('country')} />

    <span class="label" id="color-label">{t('form.color')}</span>
    <div class="chips" id="color-chips" role="group" aria-labelledby="color-label">
      {#each WINE_COLORS as color (color)}
        <button
          type="button"
          class="chip"
          class:active={draft.color === color}
          aria-pressed={draft.color === color}
          onclick={() => { draft.color = color; touch('color') }}
        >
          {t(`color.${color}`)}
        </button>
      {/each}
    </div>

    <label for="size">{t('form.size')}</label>
    <select id="size" bind:value={draft.sizeCl} onchange={() => touch('sizeCl')}>
      {#each sizes as cl (cl)}
        <option value={cl}>{sizeLabel(cl)}</option>
      {/each}
    </select>

    <label for="tag-input">{t('form.tags')}</label>
    <ChipInput
      bind:this={tagInput}
      bind:values={draft.tags}
      id="tag-input"
      onchange={() => touch('tags')}
      placeholder={t('form.addTag')}
      suggestions={distinctTags(store.wines)}
    />

    {@render extra?.()}

    <div class="row actions">
      <button type="button" disabled={saving} onclick={oncancel}>{t('form.cancel')}</button>
      <button type="submit" class="primary grow" disabled={saving || busy || saveBlocked || preparing}>
        {#if preparing}<Spinner label={t('form.preparingPhoto')} />{/if}{t('form.save')}
      </button>
    </div>
  </fieldset>
</form>

<style>
  .label {
    display: block;
    margin: 0.9rem 0.25rem 0.3rem;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--on-surface-variant);
  }

  .warn {
    color: var(--error);
    font-size: 0.85rem;
    margin: 0.4rem 0 0;
  }

  .preview {
    max-width: 40%;
    border-radius: 10px;
    display: block;
    margin: 0 auto;
  }

  .actions {
    margin-top: 1.25rem;
  }

  .suggestions {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
    overflow: hidden;
  }

  .suggestions button {
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    width: 100%;
    min-height: 56px;
    padding: 0.5rem 1rem;
    border: none;
    border-radius: inherit;
    background: var(--surface-container-high);
    color: var(--on-surface);
    font-weight: 600;
    text-align: left;
  }

  .suggestions .muted {
    font-weight: 400;
  }

  .lwin {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin: 0.5rem 0.25rem 0;
  }
</style>
