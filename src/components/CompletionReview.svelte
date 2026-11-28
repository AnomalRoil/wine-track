<script lang="ts">
  import type { Snippet } from 'svelte'
  import { t, type MessageKey } from '../lib/i18n.svelte'
  import { acceptPending, active, edit, formatValue, pendingCount, setStatus, type ReviewField, type Suggestion } from '../lib/review'
  import { WINE_COLORS } from '../lib/types'
  import Icon from './Icon.svelte'

  let {
    suggestions,
    disabled = false,
    bulk = true,
    note,
    onchange,
  }: {
    suggestions: Suggestion[]
    disabled?: boolean
    /** Shows the accept and reject line actions. */
    bulk?: boolean
    /** Shown under a suggestion's value. */
    note?: Snippet<[Suggestion]>
    onchange: (next: Suggestion[]) => void
  } = $props()

  // By field and source: bulk actions replace the suggestion objects while one is edited.
  let editing = $state<Pick<Suggestion, 'field' | 'source'> | null>(null)
  let value = $state('')
  let invalid = $state(false)

  const LABELS: Record<ReviewField, MessageKey> = {
    grapes: 'form.grapes',
    region: 'form.region',
    appellation: 'form.appellation',
    country: 'form.country',
    color: 'form.color',
    lwin: 'io.review.field.lwin',
  }

  function shown(s: Suggestion): string {
    if (s.field === 'color') return t(`color.${s.value}`)
    return formatValue(s)
  }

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

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      save()
    } else if (e.key === 'Escape') editing = null
  }
</script>

<div class="review">
  {#each active(suggestions) as s (s.field)}
    {@const field = t(LABELS[s.field])}
    <div class="field {s.status}">
      <div class="text">
        <span class="label">{field}</span>
        {#if isEditing(s)}
          {#if s.field === 'color'}
            <select aria-label={field} bind:value {onkeydown}>
              {#each WINE_COLORS as color (color)}<option value={color}>{t(`color.${color}`)}</option>{/each}
            </select>
          {:else}
            <!-- svelte-ignore a11y_autofocus -->
            <input
              aria-label={field}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'review-invalid' : undefined}
              bind:value
              oninput={() => (invalid = false)}
              {onkeydown}
              autofocus
            />
            {#if invalid}<span class="error" id="review-invalid">{t(`io.review.invalid.${s.field === 'lwin' ? 'lwin' : 'value'}`)}</span>{/if}
          {/if}
        {:else}
          <span class="value">{shown(s)}</span>
        {/if}
        <span class="source">{origin(s)}</span>
        {@render note?.(s)}
      </div>
      <div class="buttons">
        {#if isEditing(s)}
          <button type="button" class="icon" aria-label={t('form.save')} {disabled} onclick={save}><Icon name="check" size={20} /></button>
          <button type="button" class="icon" aria-label={t('form.cancel')} onclick={() => (editing = null)}><Icon name="close" size={20} /></button>
        {:else}
          {#if s.status !== 'accepted'}
            <button type="button" class="icon" aria-label={t('io.review.accept', { field })} {disabled} onclick={() => onchange(setStatus(suggestions, s, 'accepted'))}>
              <Icon name="check" size={20} />
            </button>
          {/if}
          {#if s.status !== 'rejected'}
            <button type="button" class="icon" aria-label={t('io.review.reject', { field })} {disabled} onclick={() => onchange(setStatus(suggestions, s, 'rejected'))}>
              <Icon name="close" size={20} />
            </button>
          {/if}
          <button type="button" class="icon" aria-label={t('io.review.edit', { field })} {disabled} onclick={() => start(s)}>
            <Icon name="edit" size={20} />
          </button>
        {/if}
      </div>
    </div>
  {/each}
  {#if bulk}
    <div class="row">
      {#if pendingCount(suggestions) > 0}
        <button type="button" class="link" {disabled} onclick={() => onchange(acceptPending(suggestions))}>{t('io.review.acceptLine')}</button>
      {/if}
      {#if suggestions.some((s) => s.status !== 'rejected')}
        <button type="button" class="link" {disabled} onclick={() => onchange(setStatus(suggestions, null, 'rejected'))}>{t('io.review.rejectLine')}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .review {
    display: grid;
    gap: 4px;
    margin-top: 0.4rem;
  }

  .field {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding-left: 0.75rem;
    border-radius: var(--shape-s);
    background: var(--surface-container-high);
  }

  .field.pending {
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
  }

  .field.pending .source,
  .field.pending button.icon {
    color: var(--on-tertiary-container);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0.35rem 0;
  }

  .label,
  .source {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .value {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .rejected .value {
    text-decoration: line-through;
    color: var(--on-surface-variant);
    font-weight: 400;
  }

  .buttons {
    display: flex;
    flex-shrink: 0;
  }

  .buttons button.icon {
    width: 44px;
    height: 44px;
  }

  .error {
    font-size: 0.75rem;
    color: var(--error);
  }

  input,
  select {
    width: 100%;
  }
</style>
