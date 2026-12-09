<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { parsePrice } from '../lib/money'

  let {
    id,
    value = $bindable(null),
    onchange,
    onedit,
  }: { id: string; value?: number | null; onchange?: (value: number | null) => void; onedit?: () => void } = $props()

  let input: HTMLInputElement | undefined = $state()
  let text = $state('')
  // The value this input last produced, so an outside change (a form reset) can be told apart from typing.
  let emitted: number | null | undefined
  const invalid = $derived(parsePrice(text) === undefined)

  $effect.pre(() => {
    if (value === emitted) return
    emitted = value
    text = value === null ? '' : String(value)
  })

  $effect(() => {
    input?.setCustomValidity(invalid ? t('io.review.invalid.value') : '')
  })

  function oninput() {
    emitted = parsePrice(text) ?? null
    value = emitted
    onedit?.()
  }

  function change() {
    if (invalid) return
    text = value === null ? '' : String(value)
    onchange?.(value)
  }
</script>

<!-- A text field rather than type="number" so "100/6" can be typed. -->
<input
  bind:this={input}
  {id}
  type="text"
  inputmode="text"
  autocomplete="off"
  aria-invalid={invalid}
  bind:value={text}
  {oninput}
  onchange={change}
/>
