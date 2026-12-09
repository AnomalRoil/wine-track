<script lang="ts">
  let { value }: { value: number } = $props()

  const full = $derived(Math.floor(value))
  const half = $derived(value - full >= 0.25)
  const formatted = $derived(value.toFixed(1))
</script>

<span class="stars" role="img" title={formatted} aria-label={`${formatted} / 5`}>{'★'.repeat(full)}{half ? '½' : ''}</span>
