<!-- @component Collapsible grouped date row with inline save and rollback on failed write. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'

  let {
    icon,
    label,
    id,
    value,
    open,
    ontoggle,
    onsave,
    children,
  }: {
    icon: 'calendar' | 'clock'
    label: string
    id: string
    value: string | null
    open: boolean
    ontoggle: () => void
    /** Saves the new date; returns true when the save failed so the input restores the stored value. */
    onsave: (next: string | null) => Promise<boolean>
    children?: Snippet
  } = $props()

  // Counts input events: a cleared and an unfinished date both read as ''.
  let edits = 0

  async function saveDate(input: HTMLInputElement) {
    const edit = edits
    // The input still shows the rejected date; leave it alone if the user has typed since.
    if ((await onsave(input.value || null)) && edits === edit) input.value = value ?? ''
  }
</script>

<button type="button" class="group-item" aria-expanded={open} onclick={ontoggle}>
  <Icon name={icon} />
  <span class="grow">{label}</span>
  <span class="value" class:set={!value}>{value ?? t('detail.set')}</span>
</button>
{#if open}
  <div class="group-item editor">
    <div class="row">
      <input
        {id}
        type="date"
        aria-label={label}
        {value}
        oninput={() => edits++}
        onchange={(e) => saveDate(e.currentTarget)}
      />
      {#if value}<button type="button" class="link" onclick={() => onsave(null)}>{t('detail.clear')}</button>{/if}
    </div>
    {@render children?.()}
  </div>
{/if}

<style>
  .group-item :global(svg) {
    color: var(--on-surface-variant);
  }

  .value {
    color: var(--on-surface-variant);
    font-variant-numeric: tabular-nums;
  }

  .value.set {
    color: var(--primary);
    font-weight: 650;
  }

  .editor {
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
  }
</style>
