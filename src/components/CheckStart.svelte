<!--
@component Asks which wines Claude checks, showing how many and what it may cost before anything starts.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { CostRange } from '../lib/checkCost'
  import { SCOPES, type Scope } from '../lib/checkRun'
  import { t } from '../lib/i18n.svelte'
  import { settings } from '../lib/settings.svelte'
  import ModalDialog from './ModalDialog.svelte'

  let {
    counts,
    estimate,
    onstart,
    oncancel,
  }: {
    /** Wines each scope covers. */
    counts: Record<Scope, number>
    /** The cost range in US dollars of checking a scope. */
    estimate: (scope: Scope) => CostRange
    onstart: (scope: Scope) => void
    oncancel: () => void
  } = $props()

  const id = $props.id()
  let scope = $state<Scope>(untrack(() => (counts.flagged > 0 ? 'flagged' : 'all')))
  const cost = $derived(estimate(scope))
  const usd = $derived(new Intl.NumberFormat(settings.locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }))
</script>

<ModalDialog labelledBy="{id}-title" dialogClass="padded" onclose={oncancel}>
  <h2 id="{id}-title">{t('check.claude')}</h2>
  <p class="muted">{t('check.claudeHint')}</p>
  <fieldset>
    <legend>{t('check.scope')}</legend>
    {#each SCOPES as option (option)}
      <label class="option">
        <input type="radio" name="{id}-scope" value={option} bind:group={scope} disabled={counts[option] === 0} />
        {t(`check.scope.${option}`, { n: counts[option] })}
      </label>
    {/each}
  </fieldset>
  <p>{t('check.estimate', { low: usd.format(cost.low), high: usd.format(cost.high), model: settings.model })}</p>
  <p class="muted">{t('check.estimateNote')}</p>
  <div class="actions">
    <button type="button" class="link" onclick={oncancel}>{t('form.cancel')}</button>
    <button type="button" class="primary" disabled={counts[scope] === 0} onclick={() => onstart(scope)}>{t('check.go')}</button>
  </div>
</ModalDialog>

<style>
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.5rem;
    font-weight: 400;
  }

  fieldset {
    margin: 0.75rem 0;
    padding: 0;
    border: none;
  }

  legend {
    margin-bottom: 0.25rem;
    font-size: 0.85rem;
    color: var(--on-surface-variant);
  }

  .option {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    min-height: 40px;
    font-size: 1rem;
    color: var(--on-surface);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
  }
</style>
