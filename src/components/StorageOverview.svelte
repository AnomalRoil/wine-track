<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import type { ScreenProps } from '../lib/screens'
  import { sortedCellars } from '../lib/store.svelte'
  import StorageCard from './StorageCard.svelte'

  let {}: Partial<ScreenProps> = $props()

  let open = $state<string | null>(null)
</script>

<h1>{t('storage.title')}</h1>
<p class="muted">{t('storage.intro')}</p>
{#each sortedCellars() as cellar (cellar.id)}
  <StorageCard {cellar} open={open === cellar.id} ontoggle={() => (open = open === cellar.id ? null : cellar.id)} />
{/each}
