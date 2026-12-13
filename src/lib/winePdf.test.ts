import { beforeEach, describe, expect, it } from 'vitest'
import { readJpeg } from './pdf'
import { settings } from './settings.svelte'
import { checkStructure, fakeJpeg, makeTasting, makeWine } from './testing'
import { emptySheet } from './tasting'
import { appellationText, pdfName, sheetPdf, wineSheet, type Sheet, type SheetBlock } from './winePdf'

beforeEach(() => {
  settings.locale = 'en'
})

const NOW = new Date(2026, 11, 13, 12)

const conterno = makeWine({
  producer: 'Paolo Conterno',
  name: 'Ginestra',
  vintage: 2022,
  appellation: 'Barolo',
  designation: 'DOCG',
  site: 'Ginestra',
  region: 'Piedmont',
  country: 'Italy',
  grapes: ['Nebbiolo'],
  drinkFrom: 2027,
  drinkUntil: 2039,
  servingMinC: 16,
  servingMaxC: 16,
  decantMinutes: 120,
  profile: { body: 8, tannin: 9, sweetness: 0, acidity: 7, fizz: 0 },
  tags: ['gift', 'cellar'],
})

function texts(sheet: Sheet): Record<string, string> {
  return Object.fromEntries(sheet.blocks.flatMap((b) => (b.kind === 'text' ? [[b.label, b.text]] : [])))
}

describe('wineSheet', () => {
  it('lists every known field after the latest tasting notes', () => {
    const tastings = [
      makeTasting({ id: 'a', date: '2026-03-02', rating: 4, notes: 'Older notes' }),
      makeTasting({ id: 'b', date: '2026-05-10', rating: 5, notes: 'Black cherry, roses.', sheet: { ...emptySheet(), conclusion: 'Keep five years.' } }),
      makeTasting({ id: 'c', date: '2026-06-01', rating: 4.5, notes: '  ' }),
    ]
    const sheet = wineSheet(conterno, tastings, 'C', NOW)
    expect(sheet).toMatchObject({ title: 'Paolo Conterno 2022', subtitle: 'Ginestra', place: 'Barolo · Piedmont, Italy', heading: 'Ginestra 2022', date: 'December 13, 2026' })
    expect(sheet.blocks.map((b) => b.label)).toEqual([
      'Tasted on May 10, 2026',
      'Appellation',
      'Site',
      'Origin',
      'Grapes',
      'Type',
      'Bottle size',
      'Drinking window',
      'Serve at',
      'Decanting',
      'Taste profile',
      'Rating',
    ])
    expect(texts(sheet)).toMatchObject({
      'Tasted on May 10, 2026': 'Black cherry, roses.\nKeep five years.',
      Appellation: 'Barolo DOCG',
      Site: 'Ginestra',
      Origin: 'Piedmont, Italy',
      Grapes: 'Nebbiolo 100%',
      Type: 'Red',
      'Bottle size': 'Standard · 75 cl',
      'Drinking window': '2027–2039',
      'Serve at': '16 °C',
      Decanting: 'Decant 120 min',
      Rating: '4.5/5 · 3 tastings',
    })
    expect(sheet.blocks.find((b) => b.kind === 'profile')).toMatchObject({
      axes: [
        { low: 'Light', high: 'Bold', value: 8 },
        { low: 'Smooth', high: 'Tannic', value: 9 },
        { low: 'Dry', high: 'Sweet', value: 0 },
        { low: 'Soft', high: 'Acidic', value: 7 },
      ],
    })
  })

  it('describes a wine without tasting notes and omits unknown fields and tags', () => {
    const sheet = wineSheet(makeWine({ name: 'Red', producer: 'Château Musar', vintage: null, country: 'Lebanon', color: 'red', tags: ['to sell'] }), [], 'C', NOW)
    expect(sheet).toMatchObject({ title: 'Château Musar', subtitle: 'Red', heading: 'Red' })
    expect(sheet.blocks).toEqual([
      { kind: 'text', label: '', text: 'A red wine.' },
      { kind: 'text', label: 'Origin', text: 'Lebanon' },
      { kind: 'text', label: 'Type', text: 'Red' },
      { kind: 'text', label: 'Bottle size', text: 'Standard · 75 cl' },
    ])
  })

  it('titles a name holding the producer once', () => {
    const sheet = wineSheet(makeWine({ name: 'Château Musar Rouge', producer: 'Château Musar', vintage: 2017 }), [], 'C', NOW)
    expect(sheet).toMatchObject({ title: 'Château Musar Rouge 2017', subtitle: '', heading: 'Château Musar Rouge 2017' })
  })

  it('uses the name alone as the title when it repeats the producer', () => {
    const sheet = wineSheet(makeWine({ name: 'Domaine X', producer: 'Domaine X', vintage: 2019, color: 'other' }), [], 'C', NOW)
    expect(sheet).toMatchObject({ title: 'Domaine X 2019', subtitle: '' })
    expect(sheet.blocks[0]).toMatchObject({ text: 'A wine.' })
  })

  it('follows the temperature unit and the UI language', () => {
    settings.locale = 'fr'
    const sheet = wineSheet({ ...conterno, grapes: ['Merlot', 'Cabernet Franc'], grapeShares: { Merlot: 60, 'Cabernet Franc': 40 } }, [makeTasting({ rating: 3.5 })], 'F', NOW)
    const fields = texts(sheet)
    expect(sheet.date).toBe('13 décembre 2026')
    expect(fields['Servir à']).toBe('61 °F')
    expect(fields['Cépages']).toMatch(/^Merlot 60\s%, Cabernet Franc 40\s%$/)
    expect(fields['Note']).toBe('3,5/5 · 1 dégustation')
    expect(sheet.blocks[0]).toMatchObject({ label: '', text: 'Un vin rouge.' })
  })
})

describe('appellationText', () => {
  const cases = [
    { name: 'appellation and designation', wine: { appellation: 'Barolo', designation: 'DOCG' }, want: 'Barolo DOCG' },
    { name: 'designation already in the appellation', wine: { appellation: 'Barolo docg', designation: 'DOCG' }, want: 'Barolo docg' },
    { name: 'designation as a word only', wine: { appellation: 'Rioja', designation: 'DOCa' }, want: 'Rioja DOCa' },
    { name: 'appellation alone', wine: { appellation: ' Pauillac ', designation: '' }, want: 'Pauillac' },
    { name: 'designation alone', wine: { appellation: '', designation: 'AVA' }, want: 'AVA' },
  ]
  it.each(cases)('$name', ({ wine, want }) => {
    expect(appellationText(wine)).toBe(want)
  })
})

describe('pdfName', () => {
  const cases = [
    { name: 'producer, name and vintage', wine: { producer: 'Paolo Conterno', name: 'Ginestra', vintage: 2022 }, want: 'paolo-conterno-ginestra-2022.pdf' },
    { name: 'accents and punctuation', wine: { producer: 'Château Musar', name: 'Rouge!', vintage: null }, want: 'chateau-musar-rouge.pdf' },
    { name: 'name repeating the producer', wine: { producer: 'Krug', name: 'Krug', vintage: null }, want: 'krug.pdf' },
    { name: 'nothing usable', wine: { producer: '', name: '葡萄酒', vintage: null }, want: 'wine.pdf' },
  ]
  it.each(cases)('$name', ({ wine, want }) => {
    expect(pdfName(makeWine(wine))).toBe(want)
  })
})

describe('sheetPdf', () => {
  it('draws the sheet with its photo on one page', () => {
    const sheet = wineSheet(conterno, [makeTasting({ notes: 'Black cherry, roses.' })], 'C', NOW)
    const { text } = checkStructure(sheetPdf(sheet, readJpeg(fakeJpeg(600, 800))))
    expect(text).toContain('/Count 1')
    expect(text).toContain('/Filter /DCTDecode')
    for (const shown of ['Paolo Conterno 2022', 'Ginestra', 'Ginestra 2022', 'Black cherry, roses.', 'Barolo DOCG', 'Site', 'Nebbiolo 100%', 'Cave Man', 'December 13, 2026', '1/1']) {
      expect(text).toContain(`(${shown}) Tj`)
    }
  })

  it('keeps every line on the page when the notes are very long', () => {
    const notes = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ')
    const sheet = wineSheet(conterno, [makeTasting({ notes })], 'C', NOW)
    const { text } = checkStructure(sheetPdf(sheet, null))
    const baselines = [...text.matchAll(/ ([\d.]+) ([\d.]+) Td \(/g)].map((m) => Number(m[2]))
    expect(Math.min(...baselines)).toBeGreaterThan(0)
    // The notes end with an ellipsis, and the fields still follow.
    expect(text).toMatch(/\x85\) Tj/)
    expect(text).toContain('(Rating) Tj')
  })

  const profile: SheetBlock = {
    kind: 'profile',
    label: 'Taste profile',
    axes: ['Light', 'Smooth', 'Dry', 'Soft'].map((low) => ({ low, high: 'High', value: 5 })),
  }
  const words = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ')

  it.each(Array.from({ length: 30 }, (_, i) => i * 12))('ends the block that runs out of room after %i grapes cleanly', (n) => {
    const sheet: Sheet = {
      title: 'A long producer name that wraps onto a second line 2022',
      subtitle: 'And a long wine name that also wraps onto a second line',
      place: 'Somewhere',
      heading: 'Heading',
      blocks: [
        { kind: 'text', label: '', text: words('note', 400) },
        { kind: 'text', label: 'Grapes', text: words('grape', n) },
        profile,
        { kind: 'text', label: 'Rating', text: '4/5' },
      ],
      date: 'today',
    }
    const { text } = checkStructure(sheetPdf(sheet, readJpeg(fakeJpeg(600, 800))))
    const shown = [...text.matchAll(/\((.*?)\) Tj/g)].map((m) => m[1])
    const grapeLines = shown.filter((line) => line.startsWith('grape'))
    const grapes = grapeLines.join(' ').split(' ').filter(Boolean).length
    const axes = ['Light', 'Smooth', 'Dry', 'Soft'].filter((low) => shown.includes(low))
    expect(axes).toHaveLength(shown.includes('Taste profile') ? 4 : 0)
    expect(shown.includes('Grapes')).toBe(n === 0 || grapes > 0)
    if (grapes > 0 && grapes < n) {
      expect(grapeLines.at(-1)).toMatch(/\x85$/)
      expect(shown).not.toContain('Taste profile')
    }
    if (shown.includes('Rating')) expect(axes).toHaveLength(4)
  })
})
