<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { MORE_SCREENS, type Screen } from '../lib/screens'
  import { APP_VERSION } from '../lib/version'
  import Icon from './Icon.svelte'

  let { onselect }: { onselect: (screen: Screen) => void } = $props()
</script>

<header class="head">
  <h1>{t('more.title')}</h1>
  <span class="version">{APP_VERSION}</span>
</header>
<div class="group">
  {#each MORE_SCREENS as screen (screen.id)}
    <button class="group-item" onclick={() => onselect(screen)}>
      <Icon name={screen.icon} />
      <span class="grow">{t(screen.label)}</span>
      {#if screen.badge?.()}<span class="badge">{screen.badge()}</span>{/if}
      <Icon name="chevron" size={20} />
    </button>
  {/each}
</div>

<style>
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
    margin: 0.75rem 0.25rem 1rem;
  }

  h1 {
    margin: 0;
  }

  .version {
    color: var(--on-surface-variant);
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .group-item {
    color: var(--on-surface);
    font-size: 1rem;
  }

  .group-item :global(svg) {
    color: var(--on-surface-variant);
  }

  .grow {
    flex: 1;
  }

  .badge {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--tertiary-container);
    color: var(--on-tertiary-container);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
