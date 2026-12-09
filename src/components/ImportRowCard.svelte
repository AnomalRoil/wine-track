<!-- @component One preview card for a CSV import row, with errors, emptied values, and completion review. -->
<script module lang="ts">
  import type { EmptiedCell } from '../lib/csvImport'
  import { t } from '../lib/i18n.svelte'
  import { STANDARD_SIZE_CL } from '../lib/types'

  export function emptiedText(cell: EmptiedCell): string {
    const params = { value: cell.value, reason: t(`io.error.${cell.reason}`), size: STANDARD_SIZE_CL, color: t('color.other') }
    const outcome = cell.reason === 'vintage' || cell.reason === 'quantity' || cell.reason === 'size' || cell.reason === 'color' ? cell.reason : null
    return t(outcome ? `io.emptied.${outcome}` : 'io.emptied', params)
  }
</script>

<script lang="ts">
  import type { ImportRow, RowMatch } from '../lib/csvImport'
  import { formatGrapes } from '../lib/grapes'
  import { cellarName } from '../lib/labels'
  import { displayName, type LwinWine } from '../lib/lwin'
  import { placeLine } from '../lib/place'
  import type { Suggestion } from '../lib/review'
  import { sortedCellars, store } from '../lib/store.svelte'
  import CompletionReview from './CompletionReview.svelte'
  import Icon from './Icon.svelte'

  let {
    row,
    match,
    lwinMatch,
    suggestions,
    disabled = false,
    onchange,
  }: {
    row: ImportRow
    match: RowMatch
    lwinMatch?: LwinWine
    suggestions?: Suggestion[]
    disabled?: boolean
    onchange: (list: Suggestion[]) => void
  } = $props()

  /** The stored wine's label when the row adds to it, so the user sees what it matched. */
  const label = $derived.by(() => {
    const d = (match.kind === 'existing' && store.wines.find((w) => w.id === match.wineId)) || row.draft
    return [d.producer, d.name, d.vintage].filter(Boolean).join(' · ')
  })

  const destination = $derived(row.cellar || cellarName(sortedCellars()[0].id))
</script>

<div class="card line" class:invalid={match.kind === 'invalid'}>
  <div class="row head">
    <span class="muted">{t('io.line', { n: row.line })}</span>
    <span class="status {match.kind}">
      {#if match.kind === 'repeat'}{t('io.status.repeat', { n: match.line })}{:else}{t(`io.status.${match.kind}`)}{/if}
    </span>
  </div>
  <div class="name">{label || '—'}</div>
  {#if match.kind === 'invalid'}
    <ul class="errors">
      {#each row.errors as error (error)}<li>{t(`io.error.${error}`)}</li>{/each}
    </ul>
  {:else}
    {#if row.emptied.length > 0}
      <ul class="emptied">
        {#each row.emptied as cell, i (i)}<li>{emptiedText(cell)}</li>{/each}
      </ul>
    {/if}
    <div class="muted">
      {[placeLine(row.draft), formatGrapes(row.draft.grapes, row.draft.grapeShares)].filter(Boolean).join(' · ')}
    </div>
    {#if suggestions}
      {#if lwinMatch}
        <div class="muted lwin"><Icon name="sparkle" size={14} />{t('lwin.importMatch', { name: displayName(lwinMatch) })}</div>
      {/if}
      <CompletionReview {suggestions} {disabled} {onchange} />
    {/if}
    {#if row.quantity > 0}
      <div class="muted">{t('io.bottlesTo', { n: row.quantity, cellar: destination })}</div>
    {:else}
      {#if row.notes || row.place}<div class="muted">{t('io.notesDropped')}</div>{/if}
      {#if row.price !== null}<div class="muted">{t('io.priceDropped')}</div>{/if}
    {/if}
  {/if}
</div>

<style>
  .line {
    margin-top: 0.5rem;
  }

  .line.invalid {
    border: 1px solid var(--error);
  }

  .head {
    justify-content: space-between;
  }

  .name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .status {
    font-size: 0.8rem;
    color: var(--primary);
  }

  .status.invalid,
  .errors {
    color: var(--error);
  }

  .emptied {
    color: var(--tertiary);
    overflow-wrap: anywhere;
  }

  ul {
    margin: 0.25rem 0 0;
    padding-left: 1.2rem;
    font-size: 0.85rem;
  }

  .lwin {
    display: flex;
    gap: 0.35rem;
    align-items: center;
    margin-top: 0.35rem;
  }
</style>
