<!--
@component Shows what a details lookup found next to what the wine has, for the user to pick what to apply.
-->
<script lang="ts">
  import { mergeAging, sourceHost } from '../lib/aging'
  import { isEmpty, type Extras, type FixField, type ReviewRow } from '../lib/details'
  import type { WineDraft } from '../lib/extract'
  import { t, type MessageKey } from '../lib/i18n.svelte'
  import { windowText } from '../lib/labels'
  import { money } from '../lib/money'
  import { edit, formatValue, type Suggestion } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import ModalDialog from './ModalDialog.svelte'
  import ReviewFieldRow, { fieldLabel, shownSuggestion } from './ReviewFieldRow.svelte'

  let {
    rows,
    draft,
    current,
    title = t('details.reviewTitle'),
    hint = t('details.reviewHint'),
    onchange,
    onapply,
    oncancel,
  }: {
    rows: ReviewRow[]
    /** The form as it is, which the field rows replace. */
    draft: WineDraft
    /** The window and value in the form, which the window and value rows replace. */
    current: Extras
    title?: string
    hint?: string
    onchange: (next: ReviewRow[]) => void
    /** Gets the rows to apply, with a value still being edited committed. */
    onapply: (rows: ReviewRow[]) => void
    oncancel: () => void
  } = $props()

  const id = $props.id()
  let editing = $state<number | null>(null)
  let text = $state('')
  let invalid = $state(false)

  const FIX_LABELS: Record<FixField, MessageKey> = { name: 'form.name', producer: 'form.producer', vintage: 'form.vintage' }

  function label(row: ReviewRow): string {
    if (row.kind === 'fix') return t(FIX_LABELS[row.field])
    if (row.kind === 'aging') return t('aging.title')
    if (row.kind === 'value') return t('detail.valuePerBottle')
    return fieldLabel(row.suggestion.field)
  }

  /** What the row replaces, empty when nothing. */
  function was(row: ReviewRow): string {
    if (row.kind === 'fix') return String(draft[row.field] ?? '')
    if (row.kind === 'aging') return windowText(current, settings.tempUnit)
    if (row.kind === 'value') return current.value === null ? '' : money(current.value)
    const field = row.suggestion.field
    return isEmpty(draft, field) ? '' : shownSuggestion({ ...row.suggestion, value: draft[field], grapeShares: draft.grapeShares } as Suggestion)
  }

  function found(row: ReviewRow): string {
    if (row.kind === 'fix') return row.value === null ? t('details.none') : String(row.value)
    if (row.kind === 'aging') return windowText(mergeAging(current, row.found), settings.tempUnit)
    if (row.kind === 'value') return money(row.found.amount)
    return shownSuggestion(row.suggestion)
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

  function onEscape(): boolean {
    if (editing === null) return false
    editing = null
    return true
  }
</script>

<ModalDialog labelledBy="{id}-title" onclose={oncancel} {onEscape}>
  <h2 id="{id}-title">{title}</h2>
  <p class="muted">{hint}</p>
  <ul>
    {#each rows as row, i (row.kind === 'field' || row.kind === 'fix' ? `${row.kind}:${row.kind === 'field' ? row.suggestion.field : row.field}` : row.kind)}
      {@const field = label(row)}
      <ReviewFieldRow
        as="li"
        rowClass={row.accepted ? 'accepted' : ''}
        highlighted={row.accepted}
        label={field}
        editing={editing === i && row.kind === 'field'}
        editKind={row.kind === 'field' ? row.suggestion.field : undefined}
        bind:editValue={text}
        {invalid}
        acceptPressed={row.accepted}
        rejectPressed={!row.accepted}
        editable={row.kind === 'field'}
        onEditInput={() => (invalid = false)}
        onsave={() => row.kind === 'field' && save(i, row.suggestion)}
        oncancelEdit={() => (editing = null)}
        onaccept={() => set(i, true)}
        onreject={() => set(i, false)}
        onedit={() => row.kind === 'field' && start(i, row.suggestion)}
      >
        {#snippet content()}
          {@const before = was(row)}
          <span class="change" class:accepted={row.accepted}><span class="was" class:none={!before}>{before || t('details.none')}</span> → <span class="value">{found(row)}</span></span>
        {/snippet}
        {#snippet meta()}
          {@render about(row)}
        {/snippet}
      </ReviewFieldRow>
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
</ModalDialog>

{#snippet about(row: ReviewRow)}
  <span class="source">
    {#if row.kind === 'field'}
      {@const s = row.suggestion}
      {t(`io.review.source.${s.source}`)}{#if s.edited}{' · '}{t('io.review.edited')}{/if}
      {#if s.field === 'grapes' && !s.edited}
        {#if s.typical}· {t('form.lookupTypical')}{/if}
        {#if s.sourceUrl}· <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">{sourceHost(s.sourceUrl)}</a>{/if}
      {/if}
    {:else if row.kind === 'fix'}
      {t(`io.review.source.${row.source}`)}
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
  h2 {
    margin: 0 0 0.5rem 0.25rem;
    font-size: 1.5rem;
    font-weight: 400;
  }

  p {
    margin: 0 0.25rem 0.75rem;
  }

  ul {
    --review-row-bg: var(--surface-container-highest);
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .source,
  .was {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .change {
    overflow-wrap: anywhere;
  }

  .change.accepted .was:not(.none) {
    text-decoration: line-through;
  }

  .value {
    font-weight: 600;
  }

  .change:not(.accepted) .value {
    font-weight: 400;
    color: var(--on-surface-variant);
  }

  a {
    color: inherit;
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
</style>
