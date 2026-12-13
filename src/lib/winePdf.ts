import { formatServing, NO_AGING, profileAxes, type TempUnit } from './aging'
import { avgRating } from './filters'
import { effectiveShares, shareLabel } from './grapes'
import { t } from './i18n.svelte'
import { shownProducer, sizeLabel, windowText, wineLines } from './labels'
import { PdfPage, renderPdf, textWidth, wrap, type Font, type Jpeg, type Rgb } from './pdf'
import { placeLine } from './place'
import { settings } from './settings.svelte'
import { identity } from './text'
import type { Tasting, Wine } from './types'

const APP_NAME = 'Cave Man'

export type SheetBlock =
  | { kind: 'text'; label: string; text: string }
  | { kind: 'profile'; label: string; axes: { low: string; high: string; value: number }[] }

/** What the shared sheet of a wine says, localized; empty parts are left out. */
export interface Sheet {
  title: string
  subtitle: string
  place: string
  heading: string
  /** The latest tasting notes or a description first, then the known fields. */
  blocks: SheetBlock[]
  date: string
}

function longDate(date: Date | string): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'long' }
  // Stored "YYYY-MM-DD" days are calendar dates, not instants.
  if (typeof date === 'string') return new Intl.DateTimeFormat(settings.locale, { ...options, timeZone: 'UTC' }).format(new Date(date))
  return new Intl.DateTimeFormat(settings.locale, options).format(date)
}

function notesBlock(wine: Wine, tastings: Tasting[]): SheetBlock {
  const text = (x: Tasting) => [x.notes.trim(), x.sheet?.conclusion.trim() ?? ''].filter(Boolean).join('\n')
  const latest = tastings.filter((x) => text(x)).reduce<Tasting | null>((a, b) => (a && a.date > b.date ? a : b), null)
  if (latest) return { kind: 'text', label: t('share.tasted', { date: longDate(latest.date) }), text: text(latest) }
  return { kind: 'text', label: '', text: t(`share.kind.${wine.color}`) }
}

/** "Barolo DOCG": the appellation followed by its designation, unless it already ends with it. */
export function appellationText(w: Pick<Wine, 'appellation' | 'designation'>): string {
  const appellation = w.appellation.trim()
  const designation = w.designation.trim()
  const [a, d] = [identity(appellation), identity(designation)]
  if (d && (a === d || a.endsWith(` ${d}`))) return appellation
  return [appellation, designation].filter(Boolean).join(' ')
}

/** The sheet of `wine` in the UI language, as made on `now`. */
export function wineSheet(wine: Wine, tastings: Tasting[], unit: TempUnit, now: Date): Sheet {
  const producer = shownProducer(wine)
  const name = wineLines(wine).name
  const vintage = wine.vintage ? ` ${wine.vintage}` : ''
  const field = (label: string, text: string | null): SheetBlock[] => (text ? [{ kind: 'text', label, text }] : [])
  const { drinkFrom, peakFrom, peakUntil, drinkUntil } = wine
  const shares = effectiveShares(wine.grapes, wine.grapeShares)
  const rating = avgRating(tastings)
  const decimal = new Intl.NumberFormat(settings.locale, { maximumFractionDigits: 1 })
  const profile = wine.profile
  return {
    title: (producer || name) + vintage,
    subtitle: producer ? name : '',
    place: placeLine(wine),
    heading: name + vintage,
    blocks: [
      notesBlock(wine, tastings),
      ...field(t('form.appellation'), appellationText(wine)),
      ...field(t('form.site'), wine.site.trim()),
      ...field(t('share.origin'), [wine.region.trim(), wine.country.trim()].filter(Boolean).join(', ')),
      ...field(
        t('form.grapes'),
        wine.grapes.map((g) => (Object.hasOwn(shares, g) ? `${g} ${shareLabel(shares[g], settings.locale)}` : g)).join(', '),
      ),
      ...field(t('form.color'), t(`color.${wine.color}`)),
      ...field(t('form.size'), sizeLabel(wine.sizeCl)),
      ...field(t('aging.title'), windowText({ ...NO_AGING, drinkFrom, peakFrom, peakUntil, drinkUntil }, unit)),
      ...field(t('detail.serveAt'), formatServing(wine.servingMinC, wine.servingMaxC, unit)),
      ...field(
        t('detail.decanting'),
        wine.decantMinutes === null ? null : wine.decantMinutes > 0 ? t('aging.decantFor', { n: wine.decantMinutes }) : t('aging.noDecant'),
      ),
      ...(profile
        ? [
            {
              kind: 'profile' as const,
              label: t('aging.profile'),
              axes: profileAxes(wine.color, profile).map((axis) => ({
                low: t(`aging.${axis}.low`),
                high: t(`aging.${axis}.high`),
                value: profile[axis],
              })),
            },
          ]
        : []),
      ...field(t('share.rating'), rating === null ? null : `${decimal.format(rating)}/5 · ${t('dashboard.tastings', { n: tastings.length })}`),
    ],
    date: longDate(now),
  }
}

/** "paolo-conterno-ginestra-2022.pdf": ASCII letters and digits only. */
export function pdfName(wine: Wine): string {
  const words = [wine.producer, wine.name === wine.producer ? '' : wine.name, wine.vintage ?? '']
  const slug = words
    .join(' ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '')
  return `${slug || 'wine'}.pdf`
}

const rgb = (hex: number): Rgb => [(hex >> 16) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255]
// The app's light theme.
const PRIMARY = rgb(0x8b3a4a)
const FRAME = rgb(0xffd9de)
const INK = rgb(0x221a1c)
const MUTED = rgb(0x6b5b5e)
const RULE = rgb(0xd8c2c5)

const MARGIN = 48
const COLUMNS = 3
const GUTTER = 22
const BODY = 9.5
const LEADING = 12.5
const SMALL = 7.5
const PHOTO_HEIGHT = 240
const FOOTER = 60

interface Row {
  height: number
  /** Moves to the next column with the row after it. */
  keep?: boolean
  draw: (page: PdfPage, x: number, y: number) => void
}

/** At most `max` lines of `text`, the last one ending with "…" when some were cut. */
function clamp(lines: string[], max: number, font: Font, size: number, width: number): string[] {
  if (lines.length <= max) return lines
  let last = lines[max - 1]
  while (last && textWidth(`${last}…`, font, size) > width) last = last.slice(0, -1)
  return [...lines.slice(0, max - 1), `${last.trimEnd()}…`]
}

function textRows(lines: string[], style: { font: Font; color: Rgb }): Row[] {
  return lines.map((line) => ({
    height: LEADING,
    draw: (page, x, y) => page.text(line, x, y + LEADING * 0.75, { ...style, size: BODY }),
  }))
}

function blockRows(block: SheetBlock, width: number, maxLines: number): Row[] {
  const label: Row[] = block.label
    ? [{ ...textRows(clamp(wrap(block.label, 'bold', BODY, width), 1, 'bold', BODY, width), { font: 'bold', color: INK })[0], height: LEADING + 3, keep: true }]
    : []
  if (block.kind === 'text') return [...label, ...textRows(clamp(wrap(block.text, 'regular', BODY, width), maxLines, 'regular', BODY, width), { font: 'regular', color: INK })]
  const side = (key: 'low' | 'high') => Math.max(...block.axes.map((a) => textWidth(a[key], 'regular', SMALL)))
  const low = side('low')
  const high = side('high')
  const track = Math.max(width - low - high - 12, 20)
  return [
    ...label,
    ...block.axes.map(
      (axis): Row => ({
        height: 15,
        draw: (page, x, y) => {
          const mid = y + 7
          page.text(axis.low, x, mid + 2.5, { size: SMALL, color: MUTED })
          const start = x + low + 6
          page.line(start, mid, start + track, mid, 2, RULE)
          page.circle(start + (track * axis.value) / 10, mid, 3.5, PRIMARY)
          page.text(axis.high, start + track + 6, mid + 2.5, { size: SMALL, color: MUTED })
        },
      }),
    ),
  ]
}

/**
 * Lays `sheet` out on one A4 page: titles, `photo` in a rounded frame, the blocks flowing
 * through three columns, and a footer. The text block that runs out of room ends with "…";
 * the blocks after it are left out.
 */
export function sheetPdf(sheet: Sheet, photo: Jpeg | null): Uint8Array<ArrayBuffer> {
  const page = new PdfPage()
  const width = page.width - 2 * MARGIN
  let y = 40
  const lines = (text: string, font: Font, size: number, leading: number, color: Rgb, max: number) => {
    for (const line of clamp(wrap(text, font, size, width), max, font, size, width)) {
      y += leading
      page.text(line, MARGIN, y, { font, size, color })
    }
  }
  lines(sheet.title, 'bold', 26, 30, INK, 2)
  if (sheet.subtitle) lines(sheet.subtitle, 'regular', 17, 22, INK, 2)
  if (sheet.place) {
    y += 4
    lines(sheet.place, 'regular', BODY, LEADING, MUTED, 1)
  }

  y += 22
  if (photo) {
    const frameWidth = Math.min(Math.max((PHOTO_HEIGHT * photo.width) / photo.height, 150), width)
    const x = (page.width - frameWidth) / 2
    page.roundedRect(x - 6, y - 6, frameWidth + 12, PHOTO_HEIGHT + 12, 30, FRAME)
    page.image(photo, x, y, frameWidth, PHOTO_HEIGHT, 24)
    y += PHOTO_HEIGHT + 34
  }

  lines(sheet.heading, 'bold', 17, 20, PRIMARY, 1)
  y += 8
  page.line(MARGIN, y, MARGIN + width, y, 0.75, RULE)
  y += 12

  const top = y
  const bottom = page.height - FOOTER - 10
  const column = (width - GUTTER * (COLUMNS - 1)) / COLUMNS
  // Notes fill at most one column.
  const notesLines = Math.max(Math.floor((bottom - top) / LEADING) - 2, 1)
  const placed: { row: Row; x: number; y: number }[] = []
  let col = 0
  for (const [i, block] of sheet.blocks.entries()) {
    const maxLines = i === 0 ? notesLines : Infinity
    const rows = blockRows(block, column, maxLines)
    const start = placed.length
    if (i > 0 && y !== top) y += 12
    let fitted = 0
    for (const [j, row] of rows.entries()) {
      const needed = row.height + (row.keep ? (rows[j + 1]?.height ?? 0) : 0)
      if (y + needed > bottom) {
        if (col + 1 === COLUMNS) break
        col++
        y = top
      }
      placed.push({ row, x: MARGIN + col * (column + GUTTER), y })
      y += row.height
      fitted++
    }
    if (fitted === rows.length) continue
    // Out of room: cut a text block with an ellipsis, drop anything else whole.
    const lines = fitted - (block.label ? 1 : 0)
    placed.length = block.kind === 'text' && lines > 0 ? start + fitted : start
    if (placed.length > start) {
      blockRows(block, column, lines).forEach((row, j) => (placed[start + j].row = row))
    }
    break
  }
  for (const { row, x, y } of placed) row.draw(page, x, y)

  const footer = page.height - FOOTER + 10
  page.line(MARGIN, footer, MARGIN + width, footer, 0.75, RULE)
  const baseline = footer + 24
  page.text(APP_NAME, MARGIN, baseline, { font: 'bold', size: 11, color: PRIMARY })
  page.text(sheet.date, (page.width - textWidth(sheet.date, 'regular', 9)) / 2, baseline, { size: 9, color: MUTED })
  page.text('1/1', MARGIN + width - textWidth('1/1', 'regular', 9), baseline, { size: 9, color: MUTED })
  return renderPdf(page, [sheet.title, sheet.subtitle].filter(Boolean).join(' – '))
}
