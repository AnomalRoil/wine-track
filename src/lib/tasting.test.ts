import { describe, expect, it } from 'vitest'
import { en } from './messages/tasting'
import { AROMA_FAMILIES, AROMA_GROUPS, answered, emptySheet, hasDetails, isEmptySheet, keyAromas, normalizeTasting, SCALES, shadeChoices, shadesFor, SHADES, tastingSave } from './tasting'
import { makeTasting } from './testing'
import { WINE_COLORS, type Photo, type TastingSheet } from './types'

function sheet(overrides: Partial<TastingSheet>): TastingSheet {
  return { ...emptySheet(), ...overrides }
}

describe('shadesFor', () => {
  const cases: { color: (typeof WINE_COLORS)[number]; want: string[] }[] = [
    { color: 'white', want: ['lemon', 'straw', 'yellow', 'gold', 'amber'] },
    { color: 'rose', want: ['salmon', 'pink', 'copper'] },
    { color: 'red', want: ['purple', 'ruby', 'garnet', 'tawny'] },
    { color: 'orange', want: ['gold', 'amber', 'orange', 'copper'] },
  ]
  for (const c of cases) {
    it(c.color, () => {
      expect(shadesFor(c.color)).toEqual(c.want)
    })
  }
  it('offers every white, rosé and red shade for colorless types', () => {
    expect(shadesFor('sparkling')).toEqual([...shadesFor('white'), ...shadesFor('rose'), ...shadesFor('red')])
  })
  it('only offers shades with a swatch', () => {
    for (const color of WINE_COLORS) {
      for (const s of shadesFor(color)) expect(SHADES, s).toHaveProperty(s)
    }
  })
})

describe('shadeChoices', () => {
  const cases: { name: string; color: (typeof WINE_COLORS)[number]; current: keyof typeof SHADES | null; want: string[] }[] = [
    { name: 'no shade', color: 'rose', current: null, want: ['salmon', 'pink', 'copper'] },
    { name: 'shade of the color', color: 'rose', current: 'pink', want: ['salmon', 'pink', 'copper'] },
    { name: 'shade of a former color', color: 'rose', current: 'ruby', want: ['salmon', 'pink', 'copper', 'ruby'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(shadeChoices(c.color, c.current)).toEqual(c.want)
    })
  }
})

describe('AROMA_GROUPS', () => {
  it('has unique aroma ids', () => {
    const all = AROMA_GROUPS.flatMap((g) => g.aromas)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('isEmptySheet', () => {
  const cases: { name: string; sheet: TastingSheet; want: boolean }[] = [
    { name: 'fresh sheet', sheet: emptySheet(), want: true },
    { name: 'blank place', sheet: sheet({ place: '  ' }), want: true },
    { name: 'place', sheet: sheet({ place: 'Home' }), want: false },
    { name: 'people', sheet: sheet({ people: ['Ana'] }), want: false },
    { name: 'photo', sheet: sheet({ photoIds: ['p1'] }), want: false },
    { name: 'scale', sheet: sheet({ acidity: 'high' }), want: false },
    { name: 'shade', sheet: sheet({ shade: 'ruby' }), want: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(isEmptySheet(c.sheet)).toBe(c.want)
    })
  }
})

describe('hasDetails', () => {
  const cases: { name: string; sheet: TastingSheet; want: boolean }[] = [
    { name: 'fresh sheet', sheet: emptySheet(), want: false },
    { name: 'place and people', sheet: sheet({ place: 'Chez Paul', people: ['Ana'] }), want: false },
    { name: 'meal', sheet: sheet({ place: 'Chez Paul', meal: 'Lamb' }), want: true },
    { name: 'photo', sheet: sheet({ photoIds: ['p1'] }), want: true },
    { name: 'scale', sheet: sheet({ acidity: 'high' }), want: true },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(hasDetails(c.sheet)).toBe(c.want)
    })
  }
})

describe('tastingSave', () => {
  const fields = { id: 't1', wineId: 'w1', date: '2026-12-01', rating: 4, notes: 'Fresh' }
  const photo = (id: string): Photo => ({ id, blob: new Blob([id]) })
  const a = photo('a')
  const cases: {
    name: string
    sheet: Partial<TastingSheet>
    pending?: Record<string, Photo>
    stored?: string[]
    keepsSheet: boolean
    added?: Photo[]
    removed?: string[]
  }[] = [
    { name: 'quick tasting', sheet: {}, keepsSheet: false },
    { name: 'blank text only', sheet: { place: '  ' }, keepsSheet: false },
    { name: 'place only', sheet: { place: 'Chez Paul' }, keepsSheet: true },
    { name: 'new photo', sheet: { photoIds: ['a'] }, pending: { a }, keepsSheet: true, added: [a] },
    { name: 'photo removed before saving', sheet: { meal: 'x' }, pending: { a }, keepsSheet: true },
    { name: 'stored photo kept', sheet: { photoIds: ['s'] }, stored: ['s'], keepsSheet: true },
    { name: 'stored photo dropped', sheet: { photoIds: ['a'] }, pending: { a }, stored: ['s'], keepsSheet: true, added: [a], removed: ['s'] },
    { name: 'sheet emptied on edit', sheet: {}, stored: ['s'], keepsSheet: false, removed: ['s'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = tastingSave(fields, sheet(c.sheet), c.pending ?? {}, c.stored)
      expect(got.tasting).toEqual(c.keepsSheet ? { ...fields, sheet: sheet(c.sheet) } : fields)
      expect(got.added).toEqual(c.added ?? [])
      expect(got.removedPhotoIds).toEqual(c.removed ?? [])
    })
  }
})

describe('normalizeTasting', () => {
  const cases: { name: string; tasting: Parameters<typeof normalizeTasting>[0]; want: ReturnType<typeof normalizeTasting> }[] = [
    { name: 'quick tasting unchanged', tasting: makeTasting(), want: makeTasting() },
    { name: 'empty sheet dropped', tasting: makeTasting({ sheet: emptySheet() }), want: makeTasting() },
    {
      name: 'missing fields filled',
      tasting: makeTasting({ sheet: { aromas: ['cork'] } as unknown as TastingSheet }),
      want: makeTasting({ sheet: sheet({ aromas: ['cork'] }) }),
    },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(normalizeTasting(c.tasting)).toEqual(c.want)
    })
  }
})

describe('keyAromas', () => {
  const cases: { name: string; sheet?: TastingSheet; max?: number; want: string[] }[] = [
    { name: 'no sheet', want: [] },
    { name: 'picker order', sheet: sheet({ aromas: ['vanilla', 'violet', 'raspberry'] }), want: ['raspberry', 'violet', 'vanilla'] },
    { name: 'faults first', sheet: sheet({ aromas: ['raspberry', 'cork'] }), want: ['cork', 'raspberry'] },
    { name: 'capped', sheet: sheet({ aromas: ['vanilla', 'violet', 'raspberry'] }), max: 2, want: ['raspberry', 'violet'] },
    { name: 'unknown aromas last', sheet: sheet({ aromas: ['wet stone', 'plum'] }), want: ['plum', 'wet stone'] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(keyAromas(c.sheet, c.max)).toEqual(c.want)
    })
  }
})

describe('answered', () => {
  it('keeps answered scales in the given order', () => {
    const s = sheet({ body: 'full', sweetness: 'dry', tannin: null })
    expect(answered(s, ['sweetness', 'tannin', 'body'])).toEqual([
      { name: 'sweetness', value: 'dry' },
      { name: 'body', value: 'full' },
    ])
  })
})

describe('tasting messages', () => {
  const keys = [
    ...Object.entries(SCALES).flatMap(([name, values]) => [`tasting.${name}`, ...values.map((v) => `tasting.${name}.${v}`)]),
    ...Object.keys(SHADES).map((s) => `tasting.shade.${s}`),
    ...AROMA_FAMILIES.map((f) => `tasting.family.${f}`),
    ...AROMA_GROUPS.filter((g) => g.id !== g.family).map((g) => `tasting.group.${g.id}`),
    ...AROMA_GROUPS.flatMap((g) => g.aromas).map((a) => `tasting.aroma.${a}`),
  ]
  for (const key of keys) {
    it(`defines ${key}`, () => {
      expect(en).toHaveProperty([key])
    })
  }
})
