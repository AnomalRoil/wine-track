<!--
@component Looks up what a wine entered by hand lacks and shows each finding for review.
Accepted fields go into the draft; an accepted window and value wait for `accepted()` at save.
-->
<script lang="ts">
  import { sourceHost } from '../lib/aging'
  import { hasPending, readDetails, rebaseReview, type DetailsReview, type Saved } from '../lib/details'
  import { canLookupDetails, changedFields, lookupDetails, wineQuery, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { failureText, windowText } from '../lib/labels'
  import { completeFromLwin, confidentMatch } from '../lib/lwin'
  import { matchLwin } from '../lib/lwinData.svelte'
  import { money } from '../lib/money'
  import { acceptPending, reapply, setStatus, suggestions as suggest, type Suggestion, type SuggestionStatus } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import type { Aging } from '../lib/types'
  import CompletionReview from './CompletionReview.svelte'
  import Icon from './Icon.svelte'
  import NeedsKey from './NeedsKey.svelte'

  let { draft = $bindable(), saved, disabled = false }: { draft: WineDraft; saved: Saved; disabled?: boolean } = $props()

  let online = $state(navigator.onLine)
  let lookingUp = $state(false)
  let note = $state<string | null>(null)
  let current = $state.raw<DetailsReview | null>(null)

  const review = $derived(current?.suggestions ?? [])
  const aging = $derived(current?.aging ?? null)
  const value = $derived(current?.value ?? null)
  const shown = $derived(review.length > 0 || aging !== null || value !== null)
  const pending = $derived(current !== null && hasPending(current))

  // What is found answers for the wine as identified when asked. The user editing what identifies
  // it, or closing the form, drops the answer; accepting or rejecting a suggestion keeps it.
  // Fields already accepted show in the form, so they stay.
  let lookups = 0
  const identity = (d: WineDraft) => `${wineQuery(d)}\n${d.sizeCl}`
  let answersFor = ''
  $effect(() => {
    const asked = identity(draft)
    if (asked === answersFor) return
    answersFor = asked
    clear()
  })
  $effect(() => clear)

  function clear() {
    lookups++
    lookingUp = false
    note = null
    current = null
  }

  async function lookup() {
    lookingUp = true
    note = null
    const asking = lookups
    const sent = $state.snapshot(draft)
    const [result, matches] = await Promise.all([
      lookupDetails(settings, settings.model, sent, settings.currency),
      sent.lwin ? Promise.resolve([]) : matchLwin([sent], 2),
    ])
    if (asking !== lookups) return
    lookingUp = false
    // Compared with the draft as it is now, so a field typed meanwhile is not proposed again.
    const now = $state.snapshot(draft)
    if (!result.ok && shown) {
      // A failed retry keeps the answer still under review.
      note = failureText(result.kind, result.detail)
      return
    }
    const match = matches[0] && confidentMatch(matches[0])
    const lwin = match ? suggest(now, completeFromLwin(now, match), 'lwin') : []
    const answer = result.ok ? readDetails(now, result.data, settings.currency) : null
    current = rebaseReview(now, saved, current, answer, lwin)
    note = result.ok ? t(hasPending(current) ? 'details.found' : 'details.notFound') : failureText(result.kind, result.detail)
  }

  /**
   * Moves the review onto a form rebased from `from` to `to`, so a rejected suggestion restores
   * the field as it is in `to` rather than as it was when the answer landed.
   */
  export function rebase(from: WineDraft, to: WineDraft) {
    if (current) current = { ...current, base: { ...to, ...changedFields(current.base, from) } }
  }

  function setReview(next: Suggestion[]) {
    if (!current) return
    const before = $state.snapshot(draft)
    const applied = reapply(before, current.base, current.suggestions, next)
    // A value the user typed is a correction like one typed in the form, not part of the answer.
    const typed = next.some((s) => s.edited && s.status === 'accepted' && !current!.suggestions.includes(s))
    const keep = !typed || identity(applied) === identity(before)
    answersFor = identity(applied)
    draft = applied
    if (keep) current = { ...current, suggestions: next }
    else clear()
  }

  function setAging(status: SuggestionStatus) {
    if (current?.aging) current = { ...current, aging: { ...current.aging, status } }
  }

  function setValue(status: SuggestionStatus) {
    if (current?.value) current = { ...current, value: { ...current.value, status } }
  }

  function setAll(status: 'accepted' | 'rejected') {
    setReview(status === 'accepted' ? acceptPending(review) : setStatus(review, null, 'rejected'))
    if (status === 'rejected' || aging?.status === 'pending') setAging(status)
    if (status === 'rejected' || value?.status === 'pending') setValue(status)
  }

  /** The drinking window and value per bottle the user accepted, for the save to apply. */
  export function accepted(): { aging: Aging | null; value: number | null } {
    return {
      aging: aging?.status === 'accepted' ? aging.found : null,
      value: value?.status === 'accepted' ? value.found.amount : null,
    }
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
      <CompletionReview suggestions={review} {disabled} bulk={false} onchange={setReview}>
        {#snippet note(s)}
          {#if s.field === 'grapes'}
            {#if s.typical}<span class="note">{t('form.lookupTypical')}</span>{/if}
            {#if s.sourceUrl}
              <a class="note" href={s.sourceUrl} target="_blank" rel="noopener noreferrer">{t('form.lookupSource', { site: sourceHost(s.sourceUrl) ?? '' })}</a>
            {/if}
          {/if}
        {/snippet}
      </CompletionReview>
    {/if}
    {#if aging}
      {@const label = t('aging.title')}
      {@const url = aging.found.windowSource?.url ?? null}
      {@const now = windowText(saved, settings.tempUnit)}
      <div class="field {aging.status}">
        <div class="text">
          <span class="label">{label}</span>
          <span class="value">{windowText(aging.found, settings.tempUnit)}</span>
          <span class="source">
            {#if aging.found.windowSource}{t(`aging.source.${aging.found.windowSource.kind}`)}{/if}
            {#if url}· <a href={url} target="_blank" rel="noopener noreferrer">{sourceHost(url)}</a>{/if}
            · {t(`io.review.status.${aging.status}`)}
          </span>
          {#if now}<span class="source">{t('details.current', { value: now })}</span>{/if}
        </div>
        {@render buttons(label, aging.status, setAging)}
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
          {#if saved.value !== null}<span class="source">{t('details.current', { value: money(saved.value) })}</span>{/if}
        </div>
        {@render buttons(label, value.status, setValue)}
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

  .note {
    font-size: 0.75rem;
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
