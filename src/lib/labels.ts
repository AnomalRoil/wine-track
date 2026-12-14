import { formatServing, type TempUnit } from './aging'
import type { StopReason } from './checkRun'
import type { FailureKind } from './extract'
import { t, type MessageKey } from './i18n.svelte'
import { store } from './store.svelte'
import { racksOf, slotName } from './racks'
import { identity } from './text'
import { aromaFamily, type ScaleName } from './tasting'
import { BOTTLE_SIZES, type Aging, type Placement, type Rack, type Wine } from './types'

export function cellarName(id: string): string {
  const cellar = store.cellars.find((c) => c.id === id)
  if (!cellar) return t('cellar.deleted')
  return cellar.name || t('cellar.default')
}

/** "Magnum · 150 cl", or "70 cl" for a volume without a name. */
export function sizeLabel(cl: number): string {
  const size = BOTTLE_SIZES.find((s) => s.cl === cl)
  return size ? `${t(`size.${size.name}`)} · ${cl} cl` : `${cl} cl`
}

export function answerLabel(name: ScaleName, value: string): string {
  return t(`tasting.${name}.${value}` as MessageKey)
}

/** Localized aroma name; aromas outside the picker are shown as stored. */
export function aromaLabel(id: string): string {
  return aromaFamily(id) ? t(`tasting.aroma.${id}` as MessageKey) : id
}

type Named = Pick<Wine, 'name' | 'producer' | 'vintage'>

/** Whole words only, so producer "Ott" stays visible next to "Cuvée Lotti". */
function words(s: string): string {
  return ` ${identity(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
}

/** The producer to show beside the name: '' when the name is empty or already contains the producer's words. */
export function shownProducer(w: Named): string {
  return w.name && !words(w.name).includes(words(w.producer)) ? w.producer : ''
}

/** A wine as two lines for lists: the name (the producer when unnamed), then "Producer · 2015". */
export function wineLines(w: Named): { name: string; detail: string } {
  return { name: w.name || w.producer, detail: [shownProducer(w), w.vintage].filter(Boolean).join(' · ') }
}

/** A wine on one line: "Name 2015 · Producer", so a truncated row keeps the name and vintage. */
export function wineLabel(w: Named): string {
  return [[w.name || w.producer, w.vintage].filter(Boolean).join(' '), shownProducer(w)].filter(Boolean).join(' · ')
}

export function rackName(rack: Rack): string {
  if (rack.name) return rack.name
  const siblings = racksOf(store.racks, rack.cellarId)
  return t('rack.unnamed', { n: siblings.findIndex((r) => r.id === rack.id) + 1 })
}

/** "B3", or "B3 at the back" for the back layer of a two-layer rack. */
export function slotLabel(slot: Pick<Placement, 'layer' | 'row' | 'column'>): string {
  const name = slotName(slot)
  return slot.layer > 0 ? t('rack.slotBack', { slot: name }) : name
}

/** "Left wall · B3", for a slot shown outside its rack. */
export function placementLabel(p: Placement): string {
  const rack = store.racks.find((r) => r.id === p.rackId)
  return rack ? `${rackName(rack)} · ${slotLabel(p)}` : slotLabel(p)
}

/** What a lookup that failed with `kind` tells the user. */
export function failureText(kind: FailureKind, detail?: string): string {
  return kind === 'unparseable' ? t('lookup.unparseable') : t(`extract.${kind}`, { detail: detail ?? '' })
}

/** Why a collection check stopped, or could not check a wine; the extraction messages speak of a photo. */
export function checkFailureText(reason: StopReason): string {
  return t(`check.why.${reason}`)
}

/** "2024–2035 · peak 2026–2030 · 14–16 °C · Decant 30 min", leaving out what `a` does not state. */
export function windowText(a: Aging, unit: TempUnit): string {
  const years = a.drinkFrom !== null || a.drinkUntil !== null ? `${a.drinkFrom ?? '…'}–${a.drinkUntil ?? '…'}` : null
  const peak = a.peakFrom !== null || a.peakUntil !== null ? t('details.peak', { years: `${a.peakFrom ?? '…'}–${a.peakUntil ?? '…'}` }) : null
  const decant = a.decantMinutes === null ? null : a.decantMinutes > 0 ? t('aging.decantFor', { n: a.decantMinutes }) : t('aging.noDecant')
  return [years, peak, formatServing(a.servingMinC, a.servingMaxC, unit), decant].filter(Boolean).join(' · ')
}
