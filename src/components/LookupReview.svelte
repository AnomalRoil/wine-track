<!--
@component Shows what a details lookup found next to what the wine has, for the user to pick what to apply.
It moves itself to `document.body` and keeps the page under it inert until it closes.
It owns a history entry, so the back button cancels it instead of leaving the form.
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import { mergeAging, sourceHost } from '../lib/aging'
  import { isEmpty, type Extras, type ReviewRow } from '../lib/details'
  import type { WineDraft } from '../lib/extract'
  import { t, type MessageKey } from '../lib/i18n.svelte'
  import { windowText } from '../lib/labels'
  import { money } from '../lib/money'
  import { pushEntry, type Entry } from '../lib/navigation'
  import { edit, formatValue, type ReviewField, type Suggestion } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import { WINE_COLORS } from '../lib/types'
  import Icon from './Icon.svelte'

  let {
    rows,
    draft,
    current,
    onchange,
    onapply,
    oncancel,
  }: {
    rows: ReviewRow[]
    /** The form as it is, which the field rows replace. */
    draft: WineDraft
    /** The window and value in the form, which the window and value rows replace. */
    current: Extras
    onchange: (next: ReviewRow[]) => void
    /** Gets the rows to apply, with a value still being edited committed. */
    onapply: (rows: ReviewRow[]) => void
    oncancel: () => void
  } = $props()

  const id = $props.id()
  let root: HTMLElement
  let editing = $state<number | null>(null)
  let text = $state('')
  let invalid = $state(false)

  const LABELS: Record<ReviewField, MessageKey> = {
    grapes: 'form.grapes',
    region: 'form.region',
    appellation: 'form.appellation',
    country: 'form.country',
    color: 'form.color',
    lwin: 'io.review.field.lwin',
  }

  onMount(() => {
    const opener = document.activeElement
    document.body.append(root)
    // jsdom has no showModal(), so the page under the dialog is made inert by hand, as KeyDialog does.
    const page = [...document.body.children].filter((el) => el !== root && !el.hasAttribute('inert'))
    for (const el of page) el.setAttribute('inert', '')
    root.querySelector<HTMLElement>('[role="dialog"]')?.focus()
    const state = history.state as Entry | null
    const depth = (state?.depth ?? 0) + 1
    pushEntry({ ...state, depth, dialog: true })
    const onpop = () => oncancel()
    window.addEventListener('popstate', onpop, { once: true })
    return () => {
      window.removeEventListener('popstate', onpop)
      if ((history.state as Entry | null)?.depth === depth) history.back()
      // Svelte only removes the nodes it finds under the form, which no longer holds this one.
      root.remove()
      for (const el of page) el.removeAttribute('inert')
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  })

  function label(row: ReviewRow): string {
    if (row.kind === 'aging') return t('aging.title')
    if (row.kind === 'value') return t('detail.valuePerBottle')
    return t(LABELS[row.suggestion.field])
  }

  function shown(s: Suggestion): string {
    if (s.field === 'color') return t(`color.${s.value}`)
    return formatValue(s)
  }

  /** What the row replaces, empty when nothing. */
  function was(row: ReviewRow): string {
    if (row.kind === 'aging') return windowText(current, settings.tempUnit)
    if (row.kind === 'value') return current.value === null ? '' : money(current.value)
    const field = row.suggestion.field
    return isEmpty(draft, field) ? '' : shown({ ...row.suggestion, value: draft[field], grapeShares: draft.grapeShares } as Suggestion)
  }

  function found(row: ReviewRow): string {
    if (row.kind === 'aging') return windowText(mergeAging(current, row.found), settings.tempUnit)
    if (row.kind === 'value') return money(row.found.amount)
    return shown(row.suggestion)
  }

  function set(i: number, accepted: boolean) {
    onchange(rows.map((r, j) => (j === i ? { ...r, accepted } : r)))
  }

  function setAll(accepted: boolean) {
    const edited = editing
    const next = committed()
    // A row its editor just rejected stays rejected.
    if (next) onchange(next.map((r, i) => (i === edited && !r.accepted ? r : { ...r, accepted })))
  }

  function start(i: number, s: Suggestion) {
    editing = i
    text = formatValue(s)
    invalid = false
  }

  /** The rows with the value being edited at `i` committed, or null when it is invalid. */
  function commit(i: number, s: Suggestion): ReviewRow[] | null {
    const [next] = edit([s], s, text) ?? []
    if (!next) {
      invalid = true
      return null
    }
    editing = null
    return rows.map((r, j) => (j === i ? { kind: 'field', suggestion: next, accepted: next.status === 'accepted' } : r))
  }

  function save(i: number, s: Suggestion) {
    const next = commit(i, s)
    if (next) onchange(next)
  }

  /** The rows with the value being edited committed, or null when it is invalid. */
  function committed(): ReviewRow[] | null {
    const row = editing === null ? null : rows[editing]
    return row?.kind === 'field' ? commit(editing!, row.suggestion) : rows
  }

  function apply() {
    const next = committed()
    if (next) onapply(next)
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    if (editing !== null) editing = null
    else oncancel()
  }
</script>

<div bind:this={root} class="layer" {onkeydown} role="presentation">
  <div class="scrim"></div>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="{id}-title" tabindex="-1">
    <h2 id="{id}-title">{t('details.reviewTitle')}</h2>
    <p class="muted">{t('details.reviewHint')}</p>
    <ul>
      {#each rows as row, i (row.kind === 'field' ? row.suggestion.field : row.kind)}
        {@const field = label(row)}
        <li class="field" class:accepted={row.accepted}>
          <div class="text">
            <span class="label">{field}</span>
            {#if editing === i && row.kind === 'field'}
              {#if row.suggestion.field === 'color'}
                <select aria-label={field} bind:value={text} onkeydown={(e) => e.key === 'Enter' && save(i, row.suggestion)}>
                  {#each WINE_COLORS as color (color)}<option value={color}>{t(`color.${color}`)}</option>{/each}
                </select>
              {:else}
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  aria-label={field}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? `${id}-invalid` : undefined}
                  bind:value={text}
                  oninput={() => (invalid = false)}
                  onkeydown={(e) => e.key === 'Enter' && save(i, row.suggestion)}
                  autofocus
                />
                {#if invalid}
                  <span class="error" id="{id}-invalid">{t(`io.review.invalid.${row.suggestion.field === 'lwin' ? 'lwin' : 'value'}`)}</span>
                {/if}
              {/if}
            {:else}
              {@const before = was(row)}
              <span class="change"><span class="was" class:none={!before}>{before || t('details.none')}</span> → <span class="value">{found(row)}</span></span>
            {/if}
            {@render about(row)}
          </div>
          <div class="buttons">
            {#if editing === i && row.kind === 'field'}
              <button type="button" class="icon" aria-label={t('form.save')} onclick={() => save(i, row.suggestion)}><Icon name="check" size={20} /></button>
              <button type="button" class="icon" aria-label={t('form.cancel')} onclick={() => (editing = null)}><Icon name="close" size={20} /></button>
            {:else}
              <button type="button" class="icon" aria-label={t('io.review.accept', { field })} aria-pressed={row.accepted} onclick={() => set(i, true)}>
                <Icon name="check" size={20} />
              </button>
              <button type="button" class="icon" aria-label={t('io.review.reject', { field })} aria-pressed={!row.accepted} onclick={() => set(i, false)}>
                <Icon name="close" size={20} />
              </button>
              {#if row.kind === 'field'}
                {@const s = row.suggestion}
                <button type="button" class="icon" aria-label={t('io.review.edit', { field })} onclick={() => start(i, s)}><Icon name="edit" size={20} /></button>
              {/if}
            {/if}
          </div>
        </li>
      {/each}
    </ul>
    <div class="bulk">
      <button type="button" class="link" onclick={() => setAll(true)}>{t('io.review.acceptAll')}</button>
      <button type="button" class="link" onclick={() => setAll(false)}>{t('details.rejectAll')}</button>
    </div>
    <div class="actions">
      <button type="button" class="link" onclick={oncancel}>{t('form.cancel')}</button>
      <button type="button" class="primary" onclick={apply}>{t('details.apply')}</button>
    </div>
  </div>
</div>

{#snippet about(row: ReviewRow)}
  <span class="source">
    {#if row.kind === 'field'}
      {@const s = row.suggestion}
      {t(`io.review.source.${s.source}`)}{#if s.edited}{' · '}{t('io.review.edited')}{/if}
      {#if s.field === 'grapes' && !s.edited}
        {#if s.typical}· {t('form.lookupTypical')}{/if}
        {#if s.sourceUrl}· <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">{sourceHost(s.sourceUrl)}</a>{/if}
      {/if}
    {:else if row.kind === 'aging'}
      {@const url = row.found.windowSource?.url ?? null}
      {#if row.found.windowSource}{t(`aging.source.${row.found.windowSource.kind}`)}{/if}
      {#if url}· <a href={url} target="_blank" rel="noopener noreferrer">{sourceHost(url)}</a>{/if}
    {:else}
      {t(`details.value.${row.found.confidence}`)}
      {#if row.found.sourceUrl}· <a href={row.found.sourceUrl} target="_blank" rel="noopener noreferrer">{sourceHost(row.found.sourceUrl)}</a>{/if}
    {/if}
  </span>
{/snippet}

<style>
  .layer {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    padding: 1rem;
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    animation: fade 200ms var(--ease);
  }

  .dialog {
    position: relative;
    width: 100%;
    max-width: 560px;
    max-height: 100%;
    overflow-y: auto;
    padding: 1.25rem 1rem;
    border-radius: var(--shape-xl);
    background: var(--surface-container-high);
    color: var(--on-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
    animation: open 250ms var(--ease);
    outline: none;
  }

  h2 {
    margin: 0 0 0.5rem 0.25rem;
    font-size: 1.5rem;
    font-weight: 400;
  }

  p {
    margin: 0 0.25rem 0.75rem;
  }

  ul {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .field {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding-left: 0.75rem;
    border-radius: var(--shape-s);
    background: var(--surface-container-highest);
  }

  .field.accepted {
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0.4rem 0;
  }

  .label,
  .source,
  .was {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .accepted .label,
  .accepted .source,
  .accepted .was,
  .accepted button.icon {
    color: var(--on-tertiary-container);
  }

  .change {
    overflow-wrap: anywhere;
  }

  .accepted .was:not(.none) {
    text-decoration: line-through;
  }

  .value {
    font-weight: 600;
  }

  .field:not(.accepted) .value {
    font-weight: 400;
    color: var(--on-surface-variant);
  }

  a {
    color: inherit;
  }

  .buttons {
    display: flex;
    flex-shrink: 0;
  }

  .buttons button.icon {
    width: 44px;
    height: 44px;
  }

  .buttons button[aria-pressed='true'] {
    background: color-mix(in srgb, currentColor 14%, transparent);
  }

  .error {
    font-size: 0.75rem;
    color: var(--error);
  }

  input,
  select {
    width: 100%;
  }

  .bulk,
  .actions {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .actions {
    justify-content: flex-end;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  @keyframes open {
    from {
      opacity: 0;
      transform: scale(0.95);
    }
  }
</style>
