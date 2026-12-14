<script lang="ts">
  import { untrack } from 'svelte'
  import { formatServing } from '../lib/aging'
  import { addYears, today } from '../lib/date'
  import { downloadFile } from '../lib/download'
  import { buildIcs, icsTimestamp, type CalendarItem } from '../lib/ics'
  import { t } from '../lib/i18n.svelte'
  import { cellarName, rackName, slotLabel, wineLabel } from '../lib/labels'
  import { money } from '../lib/money'
  import { makeThumb, processPhoto } from '../lib/photo'
  import { makeCover, MAX_PHOTOS, replacePhoto } from '../lib/photos'
  import { transcribeWine } from '../lib/transcribe'
  import { usePhotoUrl } from '../lib/photoUrl.svelte'
  import { useOverlay } from '../lib/overlay.svelte'
  import { placementsOf } from '../lib/racks'
  import { settings } from '../lib/settings.svelte'
  import { shareFile } from '../lib/share'
  import { useSheetFile } from '../lib/sheetFile.svelte'
  import { averageBuyPrice, bottlesOf, tastedOnly } from '../lib/stock'
  import {
    addToWine,
    currentStock,
    movementsFor,
    patchWine,
    removeWine,
    savePhotoTexts,
    sortedCellars,
    store,
    storeGeneration,
    tastingsFor,
  } from '../lib/store.svelte'
  import type { Photo, Placement, Wine } from '../lib/types'
  import AgingPanel from './AgingPanel.svelte'
  import Icon from './Icon.svelte'
  import ModalDialog from './ModalDialog.svelte'
  import MovementHistory from './MovementHistory.svelte'
  import PhotoPicker from './PhotoPicker.svelte'
  import PhotoStrip from './PhotoStrip.svelte'
  import StockPanel from './StockPanel.svelte'
  import StorageHint from './StorageHint.svelte'
  import TastingsSection from './TastingsSection.svelte'
  import ValuePanel from './ValuePanel.svelte'
  import WineDateRow from './WineDateRow.svelte'
  import WineEditView from './WineEditView.svelte'
  import WineHero from './WineHero.svelte'

  let {
    wineId,
    onclose,
    onlocate,
  }: { wineId: string; onclose: () => void; onlocate?: (wineId: string) => void } = $props()

  const wine = $derived(store.wines.find((w) => w.id === wineId))
  const tastings = $derived(tastingsFor(wineId))

  let editing = $state(false)
  useOverlay(
    () => editing,
    () => (editing = false),
  )
  let menu = $state(false)
  /** The summary row or tile whose editor is open. */
  let open = $state<'value' | 'drinkBy' | 'tasteAgain' | 'history' | null>(null)
  const photo = usePhotoUrl(() => wine?.photoIds[0])
  let strip = $state<PhotoStrip>()
  let pickingPhoto = $state(false)
  let pickFailed = $state<'add' | 'replace' | null>(null)
  /** Photos the latest add left out, the wine being full meanwhile. */
  let notAdded = $state(0)
  let aging = $state<AgingPanel>()
  let sharing = $state(false)
  /** A sheet built after the tap, waiting for a second tap that may still open the share sheet. */
  let built = $state.raw<File | null>(null)
  const sheet = useSheetFile(() => wine && { wine, tastings })

  // Reads the text of photos added since the last visit, or never read, in the background.
  const photoKey = $derived(wine?.photoIds.join(' '))
  $effect(() => {
    if (photoKey !== undefined) untrack(() => void transcribeWine(wineId))
  })

  const stock = $derived(currentStock())
  const total = $derived(bottlesOf(stock, wineId))
  const tasted = $derived(tastedOnly(stock, tastings).has(wineId))
  const perCellar = $derived(
    sortedCellars()
      .map((c) => ({ id: c.id, n: bottlesOf(stock, wineId, c.id) }))
      .filter((c) => c.n !== 0),
  )
  /** "Home cellar · Left wall: A1, A2, B3" per rack, in cellar and rack order. */
  const placed = $derived(
    sortedCellars().flatMap((c) => {
      const byRack = new Map<string, Placement[]>()
      for (const p of placementsOf(store.racks, store.placements, wineId, c.id)) byRack.set(p.rackId, [...(byRack.get(p.rackId) ?? []), p])
      const cellar = store.cellars.length > 1 ? `${cellarName(c.id)} · ` : ''
      return [...byRack].map(([rackId, slots]) => {
        const rack = store.racks.find((r) => r.id === rackId)!
        return `${cellar}${rackName(rack)}: ${slots.map(slotLabel).join(', ')}`
      })
    }),
  )
  const buyPrice = $derived(averageBuyPrice(store.movements, wineId))
  const perBottle = $derived(wine?.value ?? buyPrice)
  const added = $derived(
    wine && wine.value !== null && buyPrice !== null && total > 0 ? (wine.value - buyPrice) * total : null,
  )
  const serving = $derived(wine && formatServing(wine.servingMinC, wine.servingMaxC, settings.tempUnit))
  const movements = $derived(movementsFor(wineId).length)

  function toggle(row: typeof open) {
    open = open === row ? null : row
  }

  /** Saves an inline edit and reports whether the save failed, after alerting. */
  async function update(patch: Partial<Wine> | ((wine: Wine) => Partial<Wine>)): Promise<boolean> {
    if (!wine) return false
    if ((await patchWine(wine.id, typeof patch === 'function' ? patch : () => patch)) !== 'failed') return false
    alert(t('form.saveFailed'))
    return true
  }

  /**
   * Saves the wine's photos as `next` makes them from the current ones, with `added` among them.
   * A change queued behind another photo write applies to the list that write left; a restore since `since` makes it stale.
   */
  async function savePhotos(
    next: (ids: string[]) => string[],
    added: Photo[] = [],
    { id = wine?.id, since = storeGeneration() } = {},
  ): Promise<'saved' | 'failed' | 'stale'> {
    if (!id) return 'stale'
    for (;;) {
      const replaces = $state.snapshot(store.wines.find((w) => w.id === id)?.photoIds)
      const photoIds = replaces && next(replaces)
      // Gone, restored, or the photo it changes was removed meanwhile.
      if (!photoIds || since !== storeGeneration() || !added.every((p) => photoIds.includes(p.id))) break
      const result = await patchWine(id, () => ({}), since, { photoIds, added, replaces })
      if (result === 'saved' || result === 'failed') return result
    }
    return 'stale'
  }

  /** Saves the wine's photos as savePhotos does, and reports whether it did, after alerting. */
  async function changePhotos(next: (ids: string[]) => string[], added: Photo[] = []): Promise<boolean> {
    const result = await savePhotos(next, added)
    if (result === 'failed') alert(t('form.saveFailed'))
    if (result === 'stale') alert(t('form.stale'))
    return result === 'saved'
  }

  function removePhoto(id: string) {
    if (confirm(t('photos.removeConfirm'))) void changePhotos((ids) => ids.filter((x) => x !== id))
  }

  async function newPhoto(file: File): Promise<Photo> {
    const blob = await processPhoto(file)
    return { id: crypto.randomUUID(), blob, thumb: await makeThumb(blob) }
  }

  /**
   * Saves the photo made from `file` as `save` does, and gives its id, or null when it was not saved.
   * The wine page shows the progress and the failure too, which outlive a viewer closed meanwhile.
   * A wine that filled up is no failure: the limit notice tells why.
   */
  async function savePicked(kind: 'add' | 'replace', file: File, save: (photo: Photo) => Promise<'saved' | 'full' | 'failed'>): Promise<string | null> {
    pickingPhoto = true
    pickFailed = null
    try {
      const photo = await newPhoto(file)
      const saved = await save(photo)
      if (saved === 'saved') return photo.id
      if (saved === 'full') return null
    } catch {
      // A picture that cannot be decoded fails like a refused save.
    } finally {
      pickingPhoto = false
    }
    pickFailed = kind
    return null
  }

  /** Adds `file` after the wine's photos. */
  function addPhoto(file: File): Promise<string | null> {
    if (!wine) return Promise.resolve(null)
    const id = wine.id
    const since = storeGeneration()
    notAdded = 0
    return savePicked('add', file, async (photo) => {
      const added = await addToWine(id, [photo], null, [], since)
      notAdded = added?.dropped ?? 0
      if (added?.wine.photoIds.includes(photo.id)) return 'saved'
      return notAdded > 0 ? 'full' : 'failed'
    })
  }

  /** Puts `file` in the place of photo `photoId`. */
  function replaceWith(photoId: string, file: File): Promise<string | null> {
    const from = { id: wine?.id, since: storeGeneration() }
    return savePicked('replace', file, async (photo) => (await savePhotos((ids) => replacePhoto(ids, photoId, photo.id), [photo], from)) === 'saved' ? 'saved' : 'failed')
  }

  // No await may come before shareFile: iOS refuses share() once the tap's task has ended.
  function share(file: File) {
    built = null
    void shareFile(file)
  }

  async function onShare() {
    if (sheet.file) return share(sheet.file)
    sharing = true
    try {
      built = await sheet.build()
    } catch {
      alert(t('share.failed'))
    } finally {
      sharing = false
    }
  }

  async function del() {
    if (!wine) return
    if (!confirm(t('detail.deleteConfirm', { n: tastings.length }))) return
    await removeWine(wine.id)
    onclose()
  }

  function calendarItems(w: Wine): CalendarItem[] {
    const items: CalendarItem[] = []
    if (w.drinkBy) {
      items.push({ uid: `${w.id}-drink`, date: w.drinkBy, summary: `${t('detail.drinkBy')}: ${wineLabel(w)}` })
    }
    if (w.tasteAgainOn) {
      items.push({ uid: `${w.id}-taste`, date: w.tasteAgainOn, summary: `${t('detail.tasteAgain')}: ${wineLabel(w)}` })
    }
    return items
  }

  function exportIcs(w: Wine) {
    menu = false
    const ics = buildIcs(calendarItems(w), icsTimestamp(new Date()))
    downloadFile('cave-man.ics', new Blob([ics], { type: 'text/calendar' }))
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (menu = false)} />

{#if !wine}
  <p class="muted">…</p>
{:else if editing}
  <WineEditView {wine} ondone={() => (editing = false)} />
{:else}
  <header class="bar">
    <button type="button" class="icon" aria-label={t('nav.back')} onclick={onclose}><Icon name="back" /></button>
    <span class="grow"></span>
    <button type="button" class="icon" aria-label={t('share.button')} disabled={sharing} onclick={onShare}>
      <Icon name="share" />
    </button>
    <button
      type="button"
      class="icon"
      class:wished={wine.wished}
      aria-pressed={wine.wished}
      aria-label={wine.wished ? t('stock.wished') : t('stock.wish')}
      onclick={() => update((w) => ({ wished: !w.wished }))}
    >
      <Icon name="heart" filled={wine.wished} />
    </button>
    <button type="button" class="edit" aria-label={t('form.editWine')} disabled={store.restoring} onclick={() => (editing = true)}>
      <Icon name="edit" size={20} />{t('detail.edit')}
    </button>
    {#if wine.drinkBy || wine.tasteAgainOn}
      <button type="button" class="icon" aria-label={t('nav.moreActions')} aria-expanded={menu} onclick={() => (menu = !menu)}>
        <Icon name="more" />
      </button>
      {#if menu}
        <button type="button" class="scrim" tabindex="-1" aria-label={t('rack.close')} onclick={() => (menu = false)}></button>
        <div class="menu" role="menu">
          <button type="button" role="menuitem" onclick={() => exportIcs(wine)}><Icon name="calendar" size={20} />{t('detail.calendar')}</button>
        </div>
      {/if}
    {/if}
  </header>

  {#if built}
    {@const file = built}
    <ModalDialog labelledBy="share-title" closeOnScrim onclose={() => (built = null)}>
      <h2 id="share-title">{t('share.ready')}</h2>
      <div class="actions">
        <button type="button" class="link" onclick={() => (built = null)}>{t('form.cancel')}</button>
        <button type="button" class="primary" onclick={() => share(file)}>{t('share.send')}</button>
      </div>
    </ModalDialog>
  {/if}

  <WineHero {wine} photoUrl={photo.url} onopen={wine.photoIds.length > 0 ? () => strip?.open(0) : undefined} />

  <section class="wine-photos">
    <PhotoStrip
      bind:this={strip}
      ids={wine.photoIds}
      cover
      thumbs={wine.photoIds.length > 1}
      removeOnThumbs={false}
      onremove={removePhoto}
      oncover={(id) => changePhotos((ids) => makeCover(ids, id))}
      oncrop={(id, cropped) => changePhotos((ids) => replacePhoto(ids, id, cropped.id), [cropped])}
      ontext={(id, text) => savePhotoTexts({ [id]: text })}
      onadd={addPhoto}
      onreplace={replaceWith}
      pickDisabled={store.restoring}
    />
    {#if wine.photoIds.length === 0}
      <PhotoPicker compact onpick={addPhoto} disabled={pickingPhoto || store.restoring} />
    {/if}
    {#if pickingPhoto}<p class="muted" role="status">{t('form.preparingPhoto')}</p>{/if}
    {#if pickFailed}<p class="error">{t(pickFailed === 'add' ? 'photos.addFailed' : 'photos.replaceFailed')}</p>{/if}
    {#if notAdded > 0}<p class="error" role="status">{t('photos.notAdded', { n: notAdded, max: MAX_PHOTOS })}</p>{/if}
  </section>

  <StockPanel wineId={wine.id} />

  <AgingPanel bind:this={aging} {wine} />

  <div class="tiles">
    <div class="tile">
      <span class="label">{tasted ? t('list.tastedOnly') : t('detail.inStock')}</span>
      <span class="big">{tasted ? '—' : total}</span>
      {#if perCellar.length > 0}
        <span class="label">{perCellar.map((c) => (perCellar.length > 1 ? `${cellarName(c.id)}: ${c.n}` : cellarName(c.id))).join(' · ')}</span>
      {/if}
    </div>
    <button type="button" class="tile" aria-expanded={open === 'value'} onclick={() => toggle('value')}>
      <span class="label">{t('detail.valuePerBottle')}</span>
      <span class="big">{perBottle === null ? '—' : money(perBottle)}</span>
      {#if added !== null && !settings.hidePrices}
        <span class="label" class:gain={added > 0} class:loss={added < 0}>
          {t('detail.gainOnStock', { amount: `${added > 0 ? '+' : ''}${money(added)}` })}
        </span>
      {/if}
    </button>
    <button type="button" class="tile" onclick={() => aging?.edit()}>
      <span class="label">{t('detail.serveAt')}</span>
      <span class="medium">{serving ?? '—'}</span>
    </button>
    <button type="button" class="tile" onclick={() => aging?.edit()}>
      <span class="label">{t('detail.decanting')}</span>
      <span class="medium">
        {wine.decantMinutes === null ? '—' : wine.decantMinutes > 0 ? t('aging.decantFor', { n: wine.decantMinutes }) : t('aging.noDecant')}
      </span>
    </button>
  </div>
  {#if open === 'value'}
    <div class="card value-panel"><ValuePanel {wine} /></div>
  {/if}

  <TastingsSection wineId={wine.id} color={wine.color} {tastings} />

  <div class="group rows">
    {#if placed.length > 0}
      <div class="group-item">
        <Icon name="pin" />
        <span class="grow placed">{t('rack.placedIn', { slots: placed.join('; ') })}</span>
        {#if onlocate}<button type="button" class="link" onclick={() => onlocate(wineId)}>{t('rack.locate')}</button>{/if}
      </div>
    {/if}
    <WineDateRow
      icon="calendar"
      label={t('detail.drinkBy')}
      id="drinkby"
      value={wine.drinkBy}
      open={open === 'drinkBy'}
      ontoggle={() => toggle('drinkBy')}
      onsave={(drinkBy) => update({ drinkBy })}
    >
      {#if wine.drinkBy}<StorageHint wineId={wine.id} until={wine.drinkBy} />{/if}
    </WineDateRow>
    <WineDateRow
      icon="clock"
      label={t('detail.tasteAgain')}
      id="tasteagain"
      value={wine.tasteAgainOn}
      open={open === 'tasteAgain'}
      ontoggle={() => toggle('tasteAgain')}
      onsave={(tasteAgainOn) => update({ tasteAgainOn })}
    >
      <div class="chips">
        {#each [1, 2, 5, 10] as years (years)}
          <button type="button" class="chip" onclick={() => update({ tasteAgainOn: addYears(today(), years) })}>
            {t(`detail.in${years}y` as 'detail.in1y')}
          </button>
        {/each}
      </div>
    </WineDateRow>
    {#if movements > 0}
      <button type="button" class="group-item" aria-expanded={open === 'history'} onclick={() => toggle('history')}>
        <Icon name="history" />
        <span class="grow">{t('stock.history')}</span>
        <span class="row-value">{t('detail.movements', { n: movements })}</span>
      </button>
      {#if open === 'history'}
        <div class="group-item editor"><MovementHistory wineId={wine.id} /></div>
      {/if}
    {/if}
  </div>

  <button type="button" class="danger delete" onclick={del}>{t('detail.deleteWine')}</button>
{/if}

<style>
  .wine-photos {
    display: flex;
    flex-direction: column;
    align-items: center;
    margin: 0.25rem 0 1rem;
  }

  .wine-photos p {
    margin: 0.4rem 0 0;
  }

  .bar {
    position: relative;
    display: flex;
    align-items: center;
    height: 56px;
    margin: -0.5rem -0.5rem 0.25rem;
  }

  .bar .icon {
    color: var(--on-surface);
  }

  .bar .wished {
    color: var(--primary);
  }

  .scrim {
    position: fixed;
    inset: 0;
    z-index: 11;
    border: none;
    border-radius: 0;
    background: transparent;
    cursor: default;
  }

  .menu {
    position: absolute;
    top: 52px;
    right: 8px;
    z-index: 12;
    display: flex;
    flex-direction: column;
    min-width: 200px;
    padding: 8px 0;
    border-radius: var(--shape-m);
    background: var(--surface-container);
    box-shadow: 0 4px 16px rgb(0 0 0 / 20%);
    animation: open 200ms var(--ease);
  }

  .menu button {
    justify-content: flex-start;
    gap: 12px;
    min-height: 48px;
    padding: 0 16px;
    border: none;
    border-radius: 0;
    color: var(--on-surface);
    font-weight: 500;
  }

  .bar .edit {
    margin: 0 4px;
    color: var(--on-surface);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .delete {
    display: flex;
    margin: 24px auto 8px;
  }

  @keyframes open {
    from {
      opacity: 0;
      transform: scale(0.9);
      transform-origin: top right;
    }
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-top: 12px;
  }

  .tile {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 2px;
    min-height: 0;
    padding: 16px;
    border: none;
    border-radius: var(--shape-l);
    background: var(--surface-container);
    color: var(--on-primary-container);
    font-weight: 400;
    text-align: left;
  }

  .tile:active:not(:disabled) {
    transform: none;
    border-radius: var(--shape-xl);
  }

  .label {
    font-size: 0.8125rem;
    color: var(--on-surface-variant);
    overflow-wrap: anywhere;
  }

  .big {
    font-size: 1.875rem;
    font-weight: 750;
    font-variant-numeric: tabular-nums;
  }

  .medium {
    font-size: 1.25rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .value-panel {
    margin-top: 12px;
  }

  .rows {
    margin-top: 12px;
  }

  .rows .group-item :global(svg) {
    color: var(--on-surface-variant);
  }

  .placed {
    font-size: 0.9rem;
  }

  .row-value {
    color: var(--on-surface-variant);
    font-variant-numeric: tabular-nums;
  }

  .editor {
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
  }

  @media (prefers-color-scheme: dark) {
    .tile {
      color: var(--on-surface);
    }
  }
</style>
