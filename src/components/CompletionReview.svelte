<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { acceptPending, active, edit, formatValue, pendingCount, setStatus, type Suggestion } from '../lib/review'
  import ReviewFieldRow, { fieldLabel, shownSuggestion } from './ReviewFieldRow.svelte'

  let {
    suggestions,
    disabled = false,
    onchange,
  }: { suggestions: Suggestion[]; disabled?: boolean; onchange: (next: Suggestion[]) => void } = $props()

  // By field and source: bulk actions replace the suggestion objects while one is edited.
  let editing = $state<Pick<Suggestion, 'field' | 'source'> | null>(null)
  let value = $state('')
  let invalid = $state(false)

  function origin(s: Suggestion): string {
    const parts = [t(`io.review.source.${s.source}`), s.edited && t('io.review.edited'), t(`io.review.status.${s.status}`)]
    return parts.filter(Boolean).join(' · ')
  }

  function isEditing(s: Suggestion): boolean {
    return editing !== null && s.field === editing.field && s.source === editing.source
  }

  function start(s: Suggestion) {
    editing = { field: s.field, source: s.source }
    value = formatValue(s)
    invalid = false
  }

  function save() {
    const target = suggestions.find(isEditing)
    if (!target) return
    const next = edit(suggestions, target, value)
    if (!next) {
      invalid = true
      return
    }
    onchange(next)
    editing = null
  }
</script>

<div class="review">
  {#each active(suggestions) as s (s.field)}
    <ReviewFieldRow
      rowClass={s.status}
      highlighted={s.status === 'pending'}
      label={fieldLabel(s.field)}
      editing={isEditing(s)}
      editKind={s.field}
      bind:editValue={value}
      {invalid}
      {disabled}
      showAccept={s.status !== 'accepted'}
      showReject={s.status !== 'rejected'}
      editable
      onEditInput={() => (invalid = false)}
      onsave={save}
      oncancelEdit={() => (editing = null)}
      onaccept={() => onchange(setStatus(suggestions, s, 'accepted'))}
      onreject={() => onchange(setStatus(suggestions, s, 'rejected'))}
      onedit={() => start(s)}
    >
      {#snippet content()}
        <span class="value" class:rejected={s.status === 'rejected'}>{shownSuggestion(s)}</span>
      {/snippet}
      {#snippet meta()}
        <span class="source">{origin(s)}</span>
      {/snippet}
    </ReviewFieldRow>
  {/each}
  <div class="row">
    {#if pendingCount(suggestions) > 0}
      <button type="button" class="link" {disabled} onclick={() => onchange(acceptPending(suggestions))}>{t('io.review.acceptLine')}</button>
    {/if}
    {#if suggestions.some((s) => s.status !== 'rejected')}
      <button type="button" class="link" {disabled} onclick={() => onchange(setStatus(suggestions, null, 'rejected'))}>{t('io.review.rejectLine')}</button>
    {/if}
  </div>
</div>

<style>
  .review {
    display: grid;
    gap: 4px;
    margin-top: 0.4rem;
  }

  .source {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .value {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .value.rejected {
    text-decoration: line-through;
    color: var(--on-surface-variant);
    font-weight: 400;
  }
</style>
