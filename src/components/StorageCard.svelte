<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { cellarName } from '../lib/labels'
  import { assessStorage } from '../lib/storage'
  import type { Cellar } from '../lib/types'
  import StorageBadge from './StorageBadge.svelte'
  import StorageChecklist from './StorageChecklist.svelte'

  let {
    cellar,
    open,
    ontoggle,
    compact = false,
  }: {
    cellar: Cellar
    open: boolean
    ontoggle: () => void
    /** Compact trigger button when collapsed (CellarSettings), vs full card with cellar name (StorageOverview). */
    compact?: boolean
  } = $props()

  const assessment = $derived(assessStorage(cellar.storage))
</script>

{#snippet advice()}
  {#if assessment.poor.length > 0}
    <ul class="advice">
      {#each assessment.poor as factor (factor)}
        <li><strong>{t(`storage.q.${factor}`)}</strong> · {t(`storage.advice.${factor}`)}</li>
      {/each}
    </ul>
  {:else if assessment.answered > 0}
    <p class="muted">{t('storage.allGood')}</p>
  {/if}
{/snippet}

{#if compact}
  <button class="link trigger" aria-expanded={open} onclick={ontoggle}>
    {t('storage.check')}
    <StorageBadge score={assessment.score} />
  </button>
  {#if open}
    <div class="card">
      <StorageChecklist {cellar} {assessment} />
      {@render advice()}
      <button class="primary done" onclick={ontoggle}>{t('storage.done')}</button>
    </div>
  {/if}
{:else}
  <section class="card overview">
    <div class="row">
      <strong class="grow">{cellarName(cellar.id)}</strong>
      <StorageBadge score={assessment.score} />
    </div>
    {#if open}
      <StorageChecklist {cellar} {assessment} />
      {@render advice()}
      <button class="primary done" onclick={ontoggle}>{t('storage.done')}</button>
    {:else}
      {@render advice()}
      <button class="link" aria-expanded={false} onclick={ontoggle}>{t('storage.edit')}</button>
    {/if}
  </section>
{/if}

<style>
  .overview {
    margin-top: 0.75rem;
  }

  .grow {
    flex: 1;
  }

  .trigger {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    padding: 0 0 0.4rem;
    font-size: 0.85rem;
  }

  .done {
    margin-top: 0.5rem;
  }

  .advice {
    margin: 0.4rem 0;
    padding-left: 1.1rem;
    font-size: 0.9rem;
  }

  .advice li {
    margin-bottom: 0.3rem;
  }
</style>
