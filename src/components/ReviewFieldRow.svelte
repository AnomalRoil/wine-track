<!-- @component One reviewable field row with accept/reject/edit controls and inline validation. -->
<script module lang="ts">
  import { t, type MessageKey } from '../lib/i18n.svelte'
  import { formatValue, type ReviewField, type Suggestion } from '../lib/review'

  const LABELS: Record<ReviewField, MessageKey> = {
    grapes: 'form.grapes',
    region: 'form.region',
    appellation: 'form.appellation',
    site: 'form.site',
    designation: 'form.designation',
    country: 'form.country',
    color: 'form.color',
    lwin: 'io.review.field.lwin',
  }

  export function fieldLabel(field: ReviewField): string {
    return t(LABELS[field])
  }

  export function shownSuggestion(s: Suggestion): string {
    return s.field === 'color' ? t(`color.${s.value}`) : formatValue(s)
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import { WINE_COLORS } from '../lib/types'
  import Icon from './Icon.svelte'

  let {
    as = 'div',
    rowClass = '',
    highlighted = false,
    label,
    editing = false,
    editKind,
    editValue = $bindable(''),
    invalid = false,
    disabled = false,
    showAccept = true,
    showReject = true,
    acceptPressed,
    rejectPressed,
    editable = false,
    onEditInput,
    onsave,
    oncancelEdit,
    onaccept,
    onreject,
    onedit,
    content,
    meta,
  }: {
    as?: 'li' | 'div'
    rowClass?: string
    highlighted?: boolean
    label: string
    editing?: boolean
    editKind?: ReviewField
    editValue?: string
    invalid?: boolean
    disabled?: boolean
    showAccept?: boolean
    showReject?: boolean
    acceptPressed?: boolean
    rejectPressed?: boolean
    editable?: boolean
    onEditInput?: () => void
    onsave?: () => void
    oncancelEdit?: () => void
    onaccept?: () => void
    onreject?: () => void
    onedit?: () => void
    content: Snippet
    meta: Snippet
  } = $props()

  const uid = $props.id()
  const invalidId = `${uid}-invalid`

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      onsave?.()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      oncancelEdit?.()
    }
  }
</script>

<svelte:element this={as} class="field {rowClass}" class:highlighted>
  <div class="text">
    <span class="label">{label}</span>
    {#if editing}
      {#if editKind === 'color'}
        <select aria-label={label} bind:value={editValue} {onkeydown}>
          {#each WINE_COLORS as color (color)}<option value={color}>{t(`color.${color}`)}</option>{/each}
        </select>
      {:else}
        <!-- svelte-ignore a11y_autofocus -->
        <input
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={invalid ? invalidId : undefined}
          bind:value={editValue}
          oninput={onEditInput}
          {onkeydown}
          autofocus
        />
        {#if invalid}
          <span class="error" id={invalidId}>{t(`io.review.invalid.${editKind === 'lwin' ? 'lwin' : 'value'}`)}</span>
        {/if}
      {/if}
    {:else}
      {@render content()}
    {/if}
    {@render meta()}
  </div>
  <div class="buttons">
    {#if editing}
      <button type="button" class="icon" aria-label={t('form.save')} {disabled} onclick={onsave}>
        <Icon name="check" size={20} />
      </button>
      <button type="button" class="icon" aria-label={t('form.cancel')} onclick={oncancelEdit}>
        <Icon name="close" size={20} />
      </button>
    {:else}
      {#if showAccept}
        <button
          type="button"
          class="icon"
          aria-label={t('io.review.accept', { field: label })}
          aria-pressed={acceptPressed}
          {disabled}
          onclick={onaccept}
        >
          <Icon name="check" size={20} />
        </button>
      {/if}
      {#if showReject}
        <button
          type="button"
          class="icon"
          aria-label={t('io.review.reject', { field: label })}
          aria-pressed={rejectPressed}
          {disabled}
          onclick={onreject}
        >
          <Icon name="close" size={20} />
        </button>
      {/if}
      {#if editable}
        <button type="button" class="icon" aria-label={t('io.review.edit', { field: label })} {disabled} onclick={onedit}>
          <Icon name="edit" size={20} />
        </button>
      {/if}
    {/if}
  </div>
</svelte:element>

<style>
  .field {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding-left: 0.75rem;
    border-radius: var(--shape-s);
    background: var(--review-row-bg, var(--surface-container-high));
  }

  .field.highlighted {
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
  }

  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0.35rem 0;
  }

  .label {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .highlighted .label,
  .highlighted button.icon,
  .highlighted :global(.source),
  .highlighted :global(.was) {
    color: var(--on-tertiary-container);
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
</style>
