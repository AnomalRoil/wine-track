<!--
@component What a collection check found for one wine: notes to dismiss, and the proposed changes to review field by field.
-->
<script lang="ts">
  import type { FindingField } from '../lib/audit'
  import type { IssueField } from '../lib/checkAi'
  import type { Note, WineReview } from '../lib/checkReview'
  import { extrasOf, type ReviewRow } from '../lib/details'
  import { draftOf } from '../lib/draft'
  import { t, type MessageKey } from '../lib/i18n.svelte'
  import { wineLabel } from '../lib/labels'
  import { store } from '../lib/store.svelte'
  import type { Wine } from '../lib/types'
  import LookupReview from './LookupReview.svelte'

  let {
    wine,
    review,
    readonly = false,
    onapply,
    ondismiss,
    onopen,
  }: {
    wine: Wine
    review: WineReview
    /** Shows the review without the actions that change the wine or the check. */
    readonly?: boolean
    /** Saves the accepted rows; false when the save did not happen. */
    onapply: (rows: ReviewRow[]) => Promise<boolean>
    ondismiss: (keys: string[]) => void
    onopen: (wine: Wine) => void
  } = $props()

  let rows = $state.raw<ReviewRow[] | null>(null)
  let failed = $state(false)

  const FIELDS: Record<FindingField | IssueField, MessageKey> = {
    name: 'form.name',
    producer: 'form.producer',
    vintage: 'form.vintage',
    grapes: 'form.grapes',
    region: 'form.region',
    appellation: 'form.appellation',
    site: 'form.site',
    designation: 'form.designation',
    country: 'form.country',
    color: 'form.color',
    window: 'aging.title',
    photos: 'check.field.photos',
    other: 'check.field.other',
  }

  function field(note: Note): string {
    return t(FIELDS[note.source === 'check' ? note.finding.field : note.issue.field])
  }

  function reason(note: Note): string {
    if (note.source === 'claude') return note.issue.problem
    const other = store.wines.find((w) => w.id === note.finding.other)
    return t(`check.reason.${note.finding.reason}`, { other: other ? wineLabel(other) : '' })
  }

  async function apply(next: ReviewRow[]) {
    failed = !(await onapply(next))
    if (!failed) rows = null
  }
</script>

<div class="wine">
  <button type="button" class="link name" onclick={() => onopen(wine)}>{wineLabel(wine)}</button>
  {#if review.stale}<p class="muted">{t('check.stale')}</p>{/if}
  {#if review.reasons.length > 0}
    <ul>
      {#each review.reasons as note (note.key)}
        <li>{@render about(note)}</li>
      {/each}
    </ul>
  {/if}
  {#if review.rows.length > 0 && !readonly}
    <button type="button" class="tonal" onclick={() => ((rows = review.rows), (failed = false))}>{t('check.review', { n: review.rows.length })}</button>
  {/if}
  {#if failed}<p class="error" role="alert">{t('form.saveFailed')}</p>{/if}
  {#if review.notes.length > 0}
    <ul>
      {#each review.notes as note (note.key)}
        <li>
          {@render about(note)}
          {#if !readonly}<button type="button" class="link" onclick={() => ondismiss([note.key])}>{t('check.dismiss')}</button>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

{#snippet about(note: Note)}
  <span class="field">{field(note)}</span>
  <span class="reason">{reason(note)}</span>
  {#if note.source === 'check' && note.finding.current}
    <span class="muted current">{t('check.current', { value: note.finding.current })}</span>
  {/if}
{/snippet}

{#if rows && !readonly}
  <LookupReview
    {rows}
    draft={draftOf(wine)}
    current={extrasOf(wine)}
    title={t('check.reviewTitle')}
    hint={t('check.reviewHint')}
    onchange={(next) => (rows = next)}
    onapply={apply}
    oncancel={() => (rows = null)}
  />
{/if}

<style>
  .wine {
    display: grid;
    gap: 0.4rem;
    justify-items: start;
    padding: 0.75rem;
    border-radius: var(--shape-m, 12px);
    background: var(--surface-container);
  }

  .name {
    padding: 0;
    font-weight: 600;
    text-align: left;
  }

  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
    width: 100%;
  }

  li {
    display: grid;
    gap: 0.1rem;
    justify-items: start;
  }

  .field {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .reason,
  .current {
    overflow-wrap: anywhere;
  }

  p {
    margin: 0;
  }
</style>
