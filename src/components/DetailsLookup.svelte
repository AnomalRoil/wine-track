<!--
@component Looks up what a wine entered by hand lacks and shows each finding for review.
Accepted fields go into the draft; an accepted window and value wait for `accepted()` at save.
-->
<script lang="ts">
  import { formatServing, sourceHost, WINDOW_KEYS } from '../lib/aging'
  import { readDetails, type ValueFound } from '../lib/details'
  import { canLookupDetails, lookupDetails, type FailureKind, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { completeFromLwin, confidentMatch } from '../lib/lwin'
  import { matchLwin } from '../lib/lwinData.svelte'
  import { money } from '../lib/money'
  import { acceptPending, merge, pendingCount, reapply, setStatus, suggestions as suggest, type Suggestion, type SuggestionStatus } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import type { Aging } from '../lib/types'
  import CompletionReview from './CompletionReview.svelte'
  import Icon from './Icon.svelte'
  import NeedsKey from './NeedsKey.svelte'

  let { draft = $bindable(), disabled = false }: { draft: WineDraft; disabled?: boolean } = $props()

  let online = $state(navigator.onLine)
  let lookingUp = $state(false)
  let note = $state<string | null>(null)
  let review = $state.raw<Suggestion[]>([])
  /** The draft when the answer landed, which a field goes back to when its suggestion is rejected. */
  let base: WineDraft | null = null
  let grapesSource = $state<string | null>(null)
  let aging = $state.raw<{ found: Aging; status: SuggestionStatus } | null>(null)
  let value = $state.raw<{ found: ValueFound; status: SuggestionStatus } | null>(null)

  const shown = $derived(review.length > 0 || aging !== null || value !== null)
  const pending = $derived(pendingCount(review) > 0 || aging?.status === 'pending' || value?.status === 'pending')

  // A pending answer, and the window and value found, are dropped when the wine they answer for
  // changes or the form closes. Fields already accepted show in the form, so they stay.
  let lookups = 0
  const asked = $derived(`${draft.name}\n${draft.producer}\n${draft.vintage}\n${draft.sizeCl}`)
  $effect(() => {
    void asked
    return () => {
      lookups++
      lookingUp = false
      note = null
      review = []
      base = null
      grapesSource = null
      aging = null
      value = null
    }
  })

  function failureText(kind: FailureKind, detail?: string): string {
    return kind === 'unparseable' ? t('lookup.unparseable') : t(`extract.${kind}`, { detail: detail ?? '' })
  }

  async function lookup() {
    lookingUp = true
    note = null
    const current = lookups
    const sent = $state.snapshot(draft)
    const [result, matches] = await Promise.all([
      lookupDetails(settings, settings.model, sent, settings.currency),
      sent.lwin ? Promise.resolve([]) : matchLwin([sent], 2),
    ])
    if (current !== lookups) return
    lookingUp = false
    // Compared with the draft as it is now, so a field typed meanwhile is not proposed again.
    const now = $state.snapshot(draft)
    const match = matches[0] && confidentMatch(matches[0])
    let found = match ? suggest(now, completeFromLwin(now, match), 'lwin') : []
    if (result.ok) {
      const details = readDetails(now, result.data, settings.currency)
      found = merge(details.suggestions, found)
      grapesSource = details.grapesSource
      aging = details.aging && { found: details.aging, status: 'pending' }
      value = details.value && { found: details.value, status: 'pending' }
    } else {
      note = failureText(result.kind, result.detail)
    }
    base = now
    review = found
    if (result.ok) note = t(shown ? 'details.found' : 'details.notFound')
  }

  function setReview(next: Suggestion[]) {
    if (base) draft = reapply($state.snapshot(draft), base, review, next)
    review = next
  }

  function setAll(status: 'accepted' | 'rejected') {
    setReview(status === 'accepted' ? acceptPending(review) : setStatus(review, null, 'rejected'))
    if (aging && (status === 'rejected' || aging.status === 'pending')) aging = { ...aging, status }
    if (value && (status === 'rejected' || value.status === 'pending')) value = { ...value, status }
  }

  /** The drinking window and value per bottle the user accepted, for the save to apply. */
  export function accepted(): { aging: Aging | null; value: number | null } {
    return {
      aging: aging?.status === 'accepted' ? aging.found : null,
      value: value?.status === 'accepted' ? value.found.amount : null,
    }
  }

  function windowText(a: Aging): string {
    const years = WINDOW_KEYS.some((k) => a[k] !== null) ? `${a.drinkFrom ?? a.peakFrom ?? '…'}–${a.drinkUntil ?? a.peakUntil ?? '…'}` : null
    const decant = a.decantMinutes === null ? null : a.decantMinutes > 0 ? t('aging.decantFor', { n: a.decantMinutes }) : t('aging.noDecant')
    return [years, formatServing(a.servingMinC, a.servingMaxC, settings.tempUnit), decant].filter(Boolean).join(' · ')
  }
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<NeedsKey
  label={lookingUp ? t('details.lookingUp') : t('details.lookup')}
  icon="search"
  link
  disabled={lookingUp || disabled || !online || !canLookupDetails(draft)}
  onclick={lookup}
/>
{#if !online}<p class="muted">{t('details.offline')}</p>{/if}
{#if note}<p class="muted">{note}</p>{/if}

{#if shown}
  <div class="details">
    {#if review.length > 0}
      <CompletionReview suggestions={review} {disabled} bulk={false} onchange={setReview} />
    {/if}
    {#if grapesSource && review.some((s) => s.field === 'grapes')}
      <p class="muted source">
        <a href={grapesSource} target="_blank" rel="noopener noreferrer">{t('form.lookupSource', { site: sourceHost(grapesSource) ?? '' })}</a>
      </p>
    {/if}
    {#if aging}
      {@const label = t('aging.title')}
      {@const url = aging.found.windowSource?.url ?? null}
      <div class="field {aging.status}">
        <div class="text">
          <span class="label">{label}</span>
          <span class="value">{windowText(aging.found)}</span>
          <span class="source">
            {#if aging.found.windowSource}{t(`aging.source.${aging.found.windowSource.kind}`)}{/if}
            {#if url}· <a href={url} target="_blank" rel="noopener noreferrer">{sourceHost(url)}</a>{/if}
            · {t(`io.review.status.${aging.status}`)}
          </span>
        </div>
        {@render buttons(label, aging.status, (status) => aging && (aging = { ...aging, status }))}
      </div>
    {/if}
    {#if value}
      {@const label = t('detail.valuePerBottle')}
      {@const url = value.found.sourceUrl}
      <div class="field {value.status}">
        <div class="text">
          <span class="label">{label}</span>
          <span class="value">{money(value.found.amount)}</span>
          <span class="source">
            {t(`details.value.${value.found.confidence}`)}
            {#if url}· <a href={url} target="_blank" rel="noopener noreferrer">{sourceHost(url)}</a>{/if}
            · {t(`io.review.status.${value.status}`)}
          </span>
        </div>
        {@render buttons(label, value.status, (status) => value && (value = { ...value, status }))}
      </div>
    {/if}
    <div class="row">
      {#if pending}<button type="button" class="link" {disabled} onclick={() => setAll('accepted')}>{t('io.review.acceptAll')}</button>{/if}
      <button type="button" class="link" {disabled} onclick={() => setAll('rejected')}>{t('details.rejectAll')}</button>
    </div>
  </div>
{/if}

{#snippet buttons(field: string, status: SuggestionStatus, set: (status: SuggestionStatus) => void)}
  <div class="buttons">
    {#if status !== 'accepted'}
      <button type="button" class="icon" aria-label={t('io.review.accept', { field })} {disabled} onclick={() => set('accepted')}>
        <Icon name="check" size={20} />
      </button>
    {/if}
    {#if status !== 'rejected'}
      <button type="button" class="icon" aria-label={t('io.review.reject', { field })} {disabled} onclick={() => set('rejected')}>
        <Icon name="close" size={20} />
      </button>
    {/if}
  </div>
{/snippet}

<style>
  .details {
    display: grid;
    gap: 4px;
  }

  .source {
    margin: 0;
    font-size: 0.75rem;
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

  .field.pending .label,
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
  .text .source {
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

  a {
    color: inherit;
  }

  .buttons {
    display: flex;
    flex-shrink: 0;
  }

  .buttons button.icon {
    width: 44px;
    height: 44px;
  }
</style>
