<!-- @component Wine tastings list with mutually exclusive add/edit tasting forms. -->
<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { useOverlay } from '../lib/overlay.svelte'
  import { removeTasting, replaceTastingPhoto, store } from '../lib/store.svelte'
  import type { Photo, Tasting, WineColor } from '../lib/types'
  import Icon from './Icon.svelte'
  import Stars from './Stars.svelte'
  import TastingForm from './TastingForm.svelte'
  import TastingSummary from './TastingSummary.svelte'

  let {
    wineId,
    color,
    tastings,
  }: {
    wineId: string
    color: WineColor
    tastings: Tasting[]
  } = $props()

  let addingTasting = $state(false)
  let editingTastingId = $state<string | null>(null)
  useOverlay(
    () => addingTasting || editingTastingId !== null,
    () => {
      addingTasting = false
      editingTastingId = null
    },
  )

  // A restore can drop the tasting being edited, and its form with it.
  $effect(() => {
    if (editingTastingId !== null && !tastings.some((tasting) => tasting.id === editingTastingId)) editingTastingId = null
  })

  function openAdd() {
    editingTastingId = null
    addingTasting = true
  }

  function openEdit(id: string) {
    addingTasting = false
    editingTastingId = id
  }

  async function cropPhoto(tasting: Tasting, id: string, photo: Photo): Promise<boolean> {
    const saved = await replaceTastingPhoto(tasting.id, id, photo)
    if (!saved) alert(t('form.saveFailed'))
    return saved
  }

  async function delTasting(tasting: Tasting) {
    if (!confirm(t('tasting.deleteConfirm'))) return
    await removeTasting(tasting)
  }
</script>

<section class="card tastings">
  <div class="row">
    <h2 class="grow">{t('detail.tastings')}</h2>
    {#if tastings.length > 0}<span class="score">{tastings[0].rating.toFixed(1)}</span>{/if}
  </div>
  {#if addingTasting}
    <TastingForm {wineId} {color} ondone={() => (addingTasting = false)} />
  {/if}
  {#if tastings.length === 0 && !addingTasting}
    <p class="muted">{t('detail.noTastings')}</p>
  {/if}
  {#each tastings as tasting (tasting.id)}
    {#if editingTastingId === tasting.id}
      <TastingForm {wineId} {color} {tasting} ondone={() => (editingTastingId = null)} />
    {:else}
      <div class="card tasting">
        <div class="row">
          <span class="muted">{tasting.date}</span>
          <Stars value={tasting.rating} />
          <span class="muted">{tasting.rating.toFixed(1)}</span>
          <span class="grow"></span>
          <button type="button" class="icon small" aria-label={t('tasting.edit')} disabled={store.restoring} onclick={() => openEdit(tasting.id)}>
            <Icon name="edit" size={20} />
          </button>
          <button type="button" class="icon small" aria-label={t('tasting.delete')} onclick={() => delTasting(tasting)}>
            <Icon name="close" size={20} />
          </button>
        </div>
        {#if tasting.notes}<p class="notes">{tasting.notes}</p>{/if}
        {#if tasting.sheet}<TastingSummary sheet={tasting.sheet} oncrop={(id, photo) => cropPhoto(tasting, id, photo)} />{/if}
      </div>
    {/if}
  {/each}
  {#if !addingTasting}
    <button type="button" class="add-tasting" disabled={store.restoring} onclick={openAdd}>{t('detail.addTasting')}</button>
  {/if}
</section>

<style>
  .tastings {
    margin-top: 12px;
    background: var(--surface-container-lowest);
  }

  .tastings h2 {
    margin: 0;
  }

  .score {
    display: flex;
    align-items: center;
    height: 32px;
    padding: 0 12px;
    border-radius: 16px;
    background: var(--primary);
    color: var(--on-primary);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .tasting {
    margin-top: 0.75rem;
    padding: 0.75rem 1rem;
    border-radius: var(--shape-l);
  }

  .small {
    width: 36px;
    height: 36px;
  }

  .notes {
    margin: 0.4rem 0 0;
    white-space: pre-wrap;
  }

  .add-tasting {
    margin-top: 0.75rem;
    min-height: 48px;
  }

  @media (prefers-color-scheme: dark) {
    .tastings {
      background: var(--surface-container-low);
    }

    .tasting {
      background: var(--surface-container);
    }
  }
</style>
