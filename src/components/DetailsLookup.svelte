<!--
@component Looks up what a wine entered by hand lacks and opens a review of what differs from the form.
Apply writes the accepted rows into `draft` and `extras`, which the form saves like any other edit.
-->
<script lang="ts">
  import { applyRows, readDetails, reviewRows, type Extras, type ReviewRow } from '../lib/details'
  import { canLookupDetails, lookupDetails, lookupKey, type WineDraft } from '../lib/extract'
  import { t } from '../lib/i18n.svelte'
  import type { PhotoTexts } from '../lib/photoText'
  import { failureText } from '../lib/labels'
  import { completeFromLwin, confidentMatch } from '../lib/lwin'
  import { findLwin, matchLwin } from '../lib/lwinData.svelte'
  import { suggestions } from '../lib/review'
  import { settings } from '../lib/settings.svelte'
  import LookupReview from './LookupReview.svelte'
  import NeedsKey from './NeedsKey.svelte'

  let {
    draft = $bindable(),
    extras = $bindable(),
    typed = () => $state.snapshot(draft),
    commitTyped = () => {},
    dropGrapeLookup = () => {},
    disabled = false,
    photoTexts = async () => [],
  }: {
    draft: WineDraft
    extras: Extras
    /** The draft with the text typed in the form's chip inputs, so the review compares against it. */
    typed?: () => WineDraft
    /** Commits that typed text once the review opens. */
    commitTyped?: () => void
    /** Drops the form's pending grape lookup, whose answer would change the draft under the review. */
    dropGrapeLookup?: () => void
    disabled?: boolean
    /** The text read on the wine's photos, sent with the lookup. */
    photoTexts?: () => Promise<PhotoTexts>
  } = $props()

  let online = $state(navigator.onLine)
  let lookingUp = $state(false)
  let message = $state<string | null>(null)
  let rows = $state.raw<ReviewRow[] | null>(null)

  // A pending answer is dropped when the form closes, saving starts, or it no longer names the same wine.
  let lookups = 0
  $effect(() => {
    if (disabled) drop()
  })
  $effect(() => {
    lookupKey(draft)
    void draft.sizeCl
    return drop
  })

  function drop() {
    lookups++
    lookingUp = false
    rows = null
    message = null
  }

  async function lookup() {
    lookingUp = true
    message = null
    const asking = ++lookups
    const sent = $state.snapshot(draft)
    const [result, match] = await Promise.all([
      photoTexts().then((texts) => lookupDetails(settings, settings.model, sent, settings.currency, texts)),
      sent.lwin ? findLwin([sent.lwin]).then(([wine]) => wine) : matchLwin([sent], 2).then(([results]) => confidentMatch(results ?? [])),
    ])
    if (asking !== lookups) return
    lookingUp = false
    // Compared with the form as it is now, so a field typed meanwhile is not proposed again.
    const now = typed()
    const lwin = match ? suggestions(now, completeFromLwin(now, match), 'lwin') : []
    const found = result.ok ? readDetails(now, result.data, settings.currency) : { suggestions: [], aging: null, value: null }
    // A value the user cannot see is never applied unasked.
    const list = reviewRows(now, extras, found, lwin).map((r) => (r.kind === 'value' && settings.hidePrices ? { ...r, accepted: false } : r))
    if (!result.ok) message = failureText(result.kind, result.detail)
    else if (list.length === 0) message = t('details.notFound')
    if (list.length === 0) return
    commitTyped()
    dropGrapeLookup()
    rows = list
  }

  function apply(next: ReviewRow[]) {
    const applied = applyRows($state.snapshot(draft), $state.snapshot(extras), next)
    draft = applied.draft
    extras = applied.extras
    rows = null
    message = null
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

{#if rows}
  <LookupReview {rows} {draft} current={extras} onchange={(next) => (rows = next)} onapply={apply} oncancel={() => (rows = null)} />
{/if}
