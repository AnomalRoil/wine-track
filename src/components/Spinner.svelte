<!-- @component A small spinning ring, named by `label` for screen readers, e.g. inside a button that waits. -->
<script lang="ts">
  let { label }: { label: string } = $props()
</script>

<span class="spinner" role="img" aria-label={label}></span>

<style>
  .spinner {
    display: inline-block;
    flex: none;
    width: 1em;
    height: 1em;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 800ms linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
