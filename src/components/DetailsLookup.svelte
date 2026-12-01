<!--
@component Looks up what a wine entered by hand lacks and opens a review of what differs from the form.
Applied fields go into the draft; an applied window and value wait for `accepted()` at save,
and are dropped once the form names another wine or size.
-->
<script lang="ts">
  import { mergeAging } from '../lib/aging'
  import { applyRows, readDetails, reviewRows, type ReviewRow, type Saved } from '../lib/details'
  import { canLookupDetails, lookupDetails, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import { failureText, windowText } from '../lib/labels'
  import { completeFromLwin, confidentMatch } from '../lib/lwin'
  import { matchLwin } from '../lib/lwinData.svelte'
  import { money } from '../lib/money'
  import { suggestions } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import type { Aging } from '../lib/types'
  import LookupReview from './LookupReview.svelte'
  import NeedsKey from './NeedsKey.svelte'

  let { draft = $bindable(), saved, disabled = false }: { draft: WineDraft; saved: Saved; disabled?: boolean } = $props()

  let online = $state(navigator.onLine)
  let lookingUp = $state(false)
  let message = $state<string | null>(null)
  let rows = $state.raw<ReviewRow[] | null>(null)
  let kept = $state.raw<{ aging: Aging | null; value: number | null }>({ aging: null, value: null })
  /** The wine the kept window and value were found for. */
  let keptFor = $state<string | null>(null)

  const current: Saved = $derived({ ...saved, ...(kept.aging && mergeAging(saved, kept.aging)), value: kept.value ?? saved.value })
  const toSave = $derived(
    [kept.aging && windowText(kept.aging, settings.tempUnit), kept.value !== null && money(kept.value)].filter(Boolean).join(' · '),
  )

  // A pending answer is dropped when the form closes, saving starts, or it no longer names the same wine.
  let lookups = 0
  $effect(() => {
    if (disabled) drop()
  })
  $effect(() => drop)
  $effect(() => {
    if (keptFor !== null && identity(draft) !== keptFor) {
      kept = { aging: null, value: null }
      keptFor = null
    }
  })

  function drop() {
    lookups++
    lookingUp = false
    rows = null
  }

  async function lookup() {
    lookingUp = true
    message = null
    const asking = ++lookups
    const sent = $state.snapshot(draft)
    const [result, matches] = await Promise.all([
      lookupDetails(settings, settings.model, sent, settings.currency),
      sent.lwin ? Promise.resolve([]) : matchLwin([sent], 2),
    ])
    if (asking !== lookups) return
    lookingUp = false
    // Compared with the form as it is now, so a field typed meanwhile is not proposed again.
    const now = $state.snapshot(draft)
    if (identity(now) !== identity(sent)) return
    const match = matches[0] && confidentMatch(matches[0])
    const lwin = match ? suggestions(now, completeFromLwin(now, match), 'lwin') : []
    const found = result.ok ? readDetails(now, result.data, settings.currency) : { suggestions: [], aging: null, value: null }
    // A value the user cannot see is never applied unasked.
    const list = reviewRows(now, current, found, lwin).map((r) => (r.kind === 'value' && settings.hidePrices ? { ...r, accepted: false } : r))
    if (!result.ok) message = failureText(result.kind, result.detail)
    else if (list.length === 0) message = t('details.notFound')
    if (list.length > 0) rows = list
  }

  function identity(d: WineDraft): string {
    return [d.name.trim(), d.producer.trim(), d.vintage ?? '', d.sizeCl].join('\n')
  }

  function apply(next: ReviewRow[]) {
    const applied = applyRows($state.snapshot(draft), next)
    draft = applied.draft
    kept = { aging: applied.aging ? mergeAging(current, applied.aging) : kept.aging, value: applied.value ?? kept.value }
    keptFor = identity(applied.draft)
    rows = null
  }

  /** The drinking window and value per bottle applied from a review, for the save to merge. */
  export function accepted(): { aging: Aging | null; value: number | null } {
    return kept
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
{#if message}<p class="muted">{message}</p>{/if}
{#if toSave}
  <p class="muted">
    {t('details.toSave', { items: toSave })}
    <button type="button" class="link" {disabled} onclick={() => (kept = { aging: null, value: null })}>{t('details.dropSaved')}</button>
  </p>
{/if}

{#if rows}
  <LookupReview {rows} {draft} {current} onchange={(next) => (rows = next)} onapply={apply} oncancel={() => (rows = null)} />
{/if}
