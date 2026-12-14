<!--
@component The collection check: local checks first, then an optional Claude pass that resumes on its own,
and the wines with findings grouped by severity, each opening a field-by-field review.
-->
<script lang="ts">
  import { SEVERITIES } from '../lib/audit'
  import {
    applyRows,
    cancelCheck,
    check,
    clearCheck,
    dismissFindings,
    localFindings,
    pauseCheck,
    resumeCheck,
    scopeIds,
    startCheck,
    startClaude,
    wineReviews,
  } from '../lib/check.svelte'
  import { checkSystem } from '../lib/checkAi'
  import { estimateCost, promptChars } from '../lib/checkCost'
  import { ongoing, progress, SCOPES, type Scope } from '../lib/checkRun'
  import { t } from '../lib/i18n.svelte'
  import { checkFailureText, wineLabel } from '../lib/labels'
  import type { ScreenProps } from '../lib/screens'
  import { settings } from '../lib/settings.svelte'
  import { store } from '../lib/store.svelte'
  import CheckStart from './CheckStart.svelte'
  import CheckWine from './CheckWine.svelte'
  import NeedsKey from './NeedsKey.svelte'

  let { onopen }: ScreenProps = $props()

  let starting = $state(false)
  let permission = $state(typeof Notification === 'undefined' ? null : Notification.permission)

  const run = $derived(check.state?.run ?? null)
  const reviews = $derived(wineReviews())
  const flagged = $derived([...reviews.values()].filter((r) => r.severity !== null).length)
  const groups = $derived(
    SEVERITIES.map((severity) => ({ severity, wines: store.wines.filter((w) => reviews.get(w.id)?.severity === severity) })).filter((g) => g.wines.length > 0),
  )
  const stale = $derived(store.wines.filter((w) => reviews.get(w.id)?.severity === null))

  function counts(): Record<Scope, number> {
    return Object.fromEntries(SCOPES.map((s) => [s, scopeIds(s).length])) as Record<Scope, number>
  }

  function estimate(scope: Scope) {
    const ids = new Set(scopeIds(scope))
    const findings = localFindings()
    const prompts = store.wines.filter((w) => ids.has(w.id)).map((w) => promptChars(w, findings.get(w.id) ?? []))
    return estimateCost(settings.model, checkSystem(settings.locale).length, prompts)
  }

  function start(scope: Scope) {
    starting = false
    check.finished = false
    startClaude(scope)
  }

  function again() {
    if (confirm(t('check.confirmAgain'))) startCheck()
  }

  function clear() {
    if (confirm(t('check.confirmClear'))) clearCheck()
  }

  function failedLabel(wineId: string): string {
    const wine = store.wines.find((w) => w.id === wineId)
    return wine ? wineLabel(wine) : ''
  }

  async function allowNotifications() {
    permission = await Notification.requestPermission()
  }
</script>

<h1>{t('check.title')}</h1>

{#if check.elsewhere}<p class="muted" role="status">{t('check.elsewhere')}</p>{/if}

{#if !check.state}
  <p class="muted">{t('check.intro')}</p>
  {#if !check.elsewhere}
    <button type="button" class="primary" disabled={store.wines.length === 0} onclick={startCheck}>{t('check.start')}</button>
  {/if}
{:else}
  <p>{flagged > 0 ? t('check.summary', { n: flagged, total: store.wines.length }) : t('check.none')}</p>

  <section aria-labelledby="claude-title">
    <h2 id="claude-title">{t('check.claude')}</h2>
    {#if run && ongoing(run)}
      {@const p = progress(run)}
      <p role="status"><strong>{t('check.progress', p)}</strong>{#if run.status === 'paused'} · {t('check.paused')}{/if}</p>
      <progress max={p.total} value={p.done}></progress>
      {#if run.status === 'running'}<p class="muted">{t('check.waiting')}</p>{/if}
      {#if run.status === 'stopped' && run.stopReason}
        <p class="error" role="alert">
          {t('check.stopped', { reason: checkFailureText(run.stopReason) })}
        </p>
      {/if}
      {#if !check.elsewhere}
        <div class="row">
          {#if run.status === 'running'}
            <button type="button" class="tonal" onclick={pauseCheck}>{t('check.pause')}</button>
          {:else}
            <button type="button" class="tonal" onclick={resumeCheck}>{t('check.resume')}</button>
          {/if}
          <button type="button" class="link" onclick={cancelCheck}>{t('check.cancel')}</button>
        </div>
      {/if}
    {:else}
      {#if run?.status === 'done'}<p class="muted">{t('check.done', { n: run.done.length })}</p>{/if}
      {#if run?.status === 'cancelled'}<p class="muted">{t('check.cancelled')}</p>{/if}
      <p class="muted">{t('check.claudeHint')}</p>
      {#if !check.elsewhere}<NeedsKey label={t('check.claude')} icon="sparkle" onclick={() => (starting = true)} />{/if}
    {/if}
    {#if run && run.failed.length > 0}
      <details>
        <summary class="muted">{t('check.failed', { n: run.failed.length })}</summary>
        <ul>
          {#each run.failed as failure (failure.wineId)}
            <li>{failedLabel(failure.wineId)}: {checkFailureText(failure.reason)}</li>
          {/each}
        </ul>
      </details>
    {/if}
    {#if permission === 'default'}
      <button type="button" class="link" onclick={allowNotifications}>{t('check.notify')}</button>
    {/if}
  </section>

  {#each groups as group (group.severity)}
    <section aria-labelledby="severity-{group.severity}">
      <h2 id="severity-{group.severity}">{t(`check.severity.${group.severity}`)}</h2>
      <div class="list">
        {#each group.wines as wine (wine.id)}
          <CheckWine
            {wine}
            review={reviews.get(wine.id)!}
            readonly={check.elsewhere}
            onapply={(rows) => applyRows(wine.id, rows)}
            ondismiss={(keys) => dismissFindings(wine.id, keys)}
            {onopen}
          />
        {/each}
      </div>
    </section>
  {/each}
  {#if stale.length > 0}
    <section>
      <h2>{t('check.stale')}</h2>
      <div class="list">
        {#each stale as wine (wine.id)}
          <CheckWine {wine} review={reviews.get(wine.id)!} readonly={check.elsewhere} onapply={(rows) => applyRows(wine.id, rows)} ondismiss={() => {}} {onopen} />
        {/each}
      </div>
    </section>
  {/if}

  {#if !check.elsewhere}
    <div class="row footer">
      {#if !ongoing(run)}<button type="button" class="tonal" onclick={again}>{t('check.again')}</button>{/if}
      <button type="button" class="link" onclick={clear}>{t('check.clear')}</button>
    </div>
  {/if}
{/if}

{#if starting && !check.elsewhere}
  <CheckStart counts={counts()} {estimate} onstart={start} oncancel={() => (starting = false)} />
{/if}

<style>
  section {
    margin-top: 1.25rem;
  }

  h2 {
    font-size: 1.1rem;
  }

  progress {
    width: 100%;
  }

  .list {
    display: grid;
    gap: 0.5rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }

  .footer {
    margin-top: 1.5rem;
  }
</style>
