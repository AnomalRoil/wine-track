import { describe, expect, it } from 'vitest'
import { emptyDraft, type WineDraft } from './extract'
import { applyLwin, completeFromLwin, fillFromCode, findCodes, lwinFields, CONFIDENT, confidentMatch, displayName, duplicateOf, lwinColor, match, parseLwin, parseLwinCode, search, words, type LwinWine } from './lwin'
import { makeWine } from './testing'

const tables = {
    title: ['', 'Domaine', 'Chateau'],
    country: ['', 'France', 'Portugal'],
    region: ['', 'Burgundy', 'Bordeaux', 'Port'],
    subRegion: ['', 'Chablis', 'Sauternes', 'Champagne'],
    colour: ['', 'White', 'Red', 'Rose'],
    subType: ['', 'Still', 'Sparkling', 'Port'],
}
const header = JSON.stringify({ format: 2, tables: { ...tables, site: ['', 'Fourchaume'], designation: ['', 'AOP', 'DOP'] } })
const rows = [
  ['1066540', '0', 'Vincent Dauvissat', 'Chablis', '1', '1', '1', '1', '1', '', '', '0', '1'],
  ['1066553', '0', 'Vincent Dauvissat', 'Chablis Grand Cru, Les Clos', '1', '1', '1', '1', '1', '', '', '0', '1'],
  ['1181812', '1', 'Jean Dauvissat', 'Chablis Premier Cru, Fourchaume', '1', '1', '1', '1', '1', '', '', '1', '1'],
  ['1012361', '2', "d'Yquem", 'Sauternes', '1', '2', '2', '1', '1', '', '', '0', '1'],
  ['1014033', '0', 'Krug', 'Grande Cuvee', '1', '0', '3', '1', '2', '', '', '0', '1'],
  ['1100001', '0', 'Taylor', 'Vintage Port', '2', '3', '0', '2', '3', '1970', '2020', '0', '2'],
  ['1100002', '0', 'Romanee', 'Rose', '1', '1', '0', '3', '1', '', '', '0', '0'],
]
const index = parseLwin(`${header}\n${rows.map((r) => r.join('\t')).join('\n')}\n`)
const byCode = (lwin: string) => index.wines.find((w) => w.lwin === lwin)!

describe('words', () => {
  const cases: [string, string[]][] = [
    ["Château d'Yquem", ['chateau', 'd', 'yquem']],
    ['ROMANÉE-CONTI', ['romanee', 'conti']],
    ['Blaufränkisch Straße', ['blaufrankisch', 'strasse']],
    ['  ', []],
    ['N°41', ['n', '41']],
    ['Romane\u0301e-Conti', ['romanee', 'conti']],
  ]
  for (const [input, want] of cases) {
    it(JSON.stringify(input), () => expect(words(input)).toEqual(want))
  }
})

describe('parseLwin', () => {
  it('joins the title to the producer and reads the tables', () => {
    expect(byCode('1181812')).toEqual({
      lwin: '1181812',
      producer: 'Domaine Jean Dauvissat',
      label: 'Chablis Premier Cru, Fourchaume',
      country: 'France',
      region: 'Burgundy',
      subRegion: 'Chablis',
      colour: 'White',
      subType: 'Still',
      site: 'Fourchaume',
      designation: 'AOP',
      firstVintage: null,
      finalVintage: null,
    })
    expect(byCode('1100001')).toMatchObject({ firstVintage: 1970, finalVintage: 2020, subRegion: '' })
  })

  it('reads a format 1 file, without site or designation', () => {
    const old = parseLwin(`${JSON.stringify({ format: 1, tables })}\n${rows.map((r) => r.slice(0, 11).join('\t')).join('\n')}\n`)
    expect(old.wines.find((w) => w.lwin === '1181812')).toMatchObject({ label: 'Chablis Premier Cru, Fourchaume', site: '', designation: '' })
    expect(old.designations).toEqual([])
  })

  it('lists the known designations', () => {
    expect(index.designations).toEqual(['AOP', 'DOP'])
  })

  it('rejects an unknown format', () => {
    expect(() => parseLwin('{"format":3,"tables":{}}\n')).toThrow()
  })

  it('does not index an empty producer key in byProducerWord', () => {
    const withEmpty = parseLwin(`${header}\n1200001\t1\tDomaine\tGeneric\t1\t1\t0\t1\t1\t\t\t0\t0\n1200002\t0\t\tNo Producer\t1\t1\t0\t1\t1\t\t\t0\t0\n`)
    expect(withEmpty.byProducerWord.has('')).toBe(false)
    expect(withEmpty.producerKeys).toEqual(['', ''])
  })
})

describe('parseLwinCode', () => {
  it.each([
    ['1066553', '1066553'],
    [' 1066553.0 ', '1066553'],
    ['10665532019', '1066553'],
    ['106655320190600750', '1066553'],
    ['106655', null],
    ['abc', null],
  ])('%s → %s', (raw, want) => {
    expect(parseLwinCode(raw)).toBe(want)
  })
})

describe('search', () => {
  const cases: { query: string; want: string[] }[] = [
    { query: 'Dauvissat', want: ['1066540', '1066553', '1181812'] },
    { query: 'dauv clos', want: ['1066553'] },
    { query: 'Jean Dauvissat', want: ['1181812'] },
    { query: 'chablis', want: ['1066540', '1066553', '1181812'] },
    { query: 'Château Yquem', want: ['1012361'] },
    { query: 'Romanée', want: ['1100002'] },
    { query: 'Romane\u0301e', want: ['1100002'] },
    { query: 'champagne', want: ['1014033'] },
    { query: 'x', want: [] },
    { query: 'zzz', want: [] },
  ]
  for (const c of cases) {
    it(c.query, () => {
      expect(search(index, c.query, 5).map((s) => s.wine.lwin)).toEqual(c.want)
    })
  }

  it('ranks an exact producer first', () => {
    expect(search(index, 'Krug', 5)[0].wine.lwin).toBe('1014033')
  })

  it('keeps the limit', () => {
    expect(search(index, 'dauvissat', 2)).toHaveLength(2)
  })
})

describe('match', () => {
  const draft = (fields: Partial<WineDraft>): WineDraft => ({ ...emptyDraft(), color: 'other', ...fields })
  const cases: { name: string; draft: WineDraft; want: string | null; confident: boolean }[] = [
    {
      name: 'label with producer and climat',
      draft: draft({ producer: 'Vincent Dauvissat', name: 'Chablis Grand Cru Les Clos', color: 'white' }),
      want: '1066553',
      confident: true,
    },
    {
      name: 'climat typed as the site',
      draft: draft({ producer: 'Vincent Dauvissat', name: 'Chablis', site: 'Les Clos', color: 'white' }),
      want: '1066553',
      confident: true,
    },
    {
      name: 'accents and title',
      draft: draft({ producer: 'Château d’Yquem', name: 'Sauternes', vintage: 2015, color: 'sweet' }),
      want: '1012361',
      confident: true,
    },
    {
      name: 'vintage outside the known range',
      draft: draft({ producer: 'Taylor', name: 'Vintage Port', vintage: 2022 }),
      want: '1100001',
      confident: false,
    },
    {
      name: 'colour disagreement',
      draft: draft({ producer: 'Vincent Dauvissat', name: 'Chablis', color: 'red' }),
      want: '1066540',
      confident: false,
    },
    {
      name: 'decomposed accents',
      draft: draft({ producer: 'Cha\u0302teau d’Yquem', name: 'Sauternes', color: 'sweet' }),
      want: '1012361',
      confident: true,
    },
    {
      name: 'classification the plain wine lacks',
      draft: draft({ producer: 'Vincent Dauvissat', name: 'Chablis Grand Cru' }),
      want: '1066553',
      confident: true,
    },
    { name: 'unknown producer', draft: draft({ producer: 'Nobody', name: 'Chablis' }), want: null, confident: false },
    { name: 'title alone', draft: draft({ producer: 'Domaine' }), want: null, confident: false },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const [best] = match(index, c.draft, 3)
      expect(best?.wine.lwin ?? null).toBe(c.want)
      expect((best?.score ?? 0) >= CONFIDENT).toBe(c.confident)
    })
  }

  it('reads a classification from the name only', () => {
    const labels = ['Cruor', 'Gran Cruor'].map((label, i) => [`120000${i}`, '0', 'Casa Gran del Siurana', label, '1', '1', '0', '2', '1', '', ''].join('\t'))
    const siurana = parseLwin(`${header}\n${labels.join('\n')}\n`)
    const [best, next] = match(siurana, draft({ producer: 'Casa Gran del Siurana', name: 'Priorat' }), 2)
    expect(next.score).toBe(best.score)
  })
})

describe('confidentMatch', () => {
  const scored = (...scores: number[]) => scores.map((score, i) => ({ wine: index.wines[i], score }))
  const cases: { name: string; results: ReturnType<typeof scored>; want: string | null }[] = [
    { name: 'none', results: [], want: null },
    { name: 'alone', results: scored(0.8), want: '1066540' },
    { name: 'clearly ahead', results: scored(0.87, 0.78), want: '1066540' },
    { name: 'tied', results: scored(0.87, 0.87), want: null },
    { name: 'exactly the margin ahead', results: scored(0.85, 0.8), want: '1066540' },
    { name: 'just under the margin ahead', results: scored(0.85, 0.801), want: null },
    { name: 'too low', results: scored(0.7), want: null },
  ]
  for (const c of cases) {
    it(c.name, () => expect(confidentMatch(c.results)?.lwin ?? null).toBe(c.want))
  }
})

describe('lwinColor', () => {
  const cases: [Pick<LwinWine, 'colour' | 'subType'>, string][] = [
    [{ colour: 'Red', subType: 'Still' }, 'red'],
    [{ colour: 'White', subType: 'Sparkling' }, 'sparkling'],
    [{ colour: 'Red', subType: 'Port' }, 'fortified'],
    [{ colour: '', subType: 'Fortified' }, 'fortified'],
    [{ colour: 'Rose', subType: 'Still' }, 'rose'],
    [{ colour: 'Mixed', subType: 'Still' }, 'other'],
  ]
  for (const [wine, want] of cases) {
    it(`${wine.colour}/${wine.subType}`, () => expect(lwinColor(wine)).toBe(want))
  }
})

describe('displayName', () => {
  it('joins producer and label', () => {
    expect(displayName(byCode('1066553'))).toBe('Vincent Dauvissat, Chablis Grand Cru, Les Clos')
    expect(displayName({ producer: '', label: 'Grange' })).toBe('Grange')
  })
})

describe('applyLwin', () => {
  const cases: { name: string; color: WineDraft['color']; lwin: string; want: WineDraft['color'] }[] = [
    { name: 'takes the colour of the wine', color: 'red', lwin: '1066553', want: 'white' },
    { name: 'keeps a sweet white', color: 'sweet', lwin: '1012361', want: 'sweet' },
    { name: 'takes sparkling', color: 'white', lwin: '1014033', want: 'sparkling' },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const got = applyLwin({ ...emptyDraft(), vintage: 2019, color: c.color, name: 'typed' }, byCode(c.lwin))
      expect(got.color).toBe(c.want)
      expect(got.lwin).toBe(c.lwin)
      expect(got.vintage).toBe(2019)
    })
  }

  it('keeps the site and designation of the draft when the wine has none', () => {
    const draft = { ...emptyDraft(), site: 'Les Perrières', designation: 'AOC' }
    expect(applyLwin(draft, byCode('1100002'))).toMatchObject({ site: 'Les Perrières', designation: 'AOC' })
  })

  it('clears the site and designation the replaced wine gave', () => {
    const picked = applyLwin(emptyDraft(), byCode('1181812'))
    expect(applyLwin(picked, byCode('1100002'), byCode('1181812'))).toMatchObject({ site: '', designation: '' })
  })

  it('keeps a site typed over the replaced wine', () => {
    const picked = { ...applyLwin(emptyDraft(), byCode('1181812')), site: 'Vaulorent' }
    expect(applyLwin(picked, byCode('1100002'), byCode('1181812')).site).toBe('Vaulorent')
  })

  it('fills name, producer and place', () => {
    expect(applyLwin(emptyDraft(), byCode('1181812'))).toMatchObject({
      name: 'Chablis Premier Cru, Fourchaume',
      producer: 'Domaine Jean Dauvissat',
      region: 'Burgundy',
      appellation: 'Chablis',
      site: 'Fourchaume',
      designation: 'AOP',
      country: 'France',
    })
    expect(applyLwin(emptyDraft(), byCode('1100001'))).toMatchObject({ region: 'Port', appellation: '' })
  })
})

describe('lwinFields', () => {
  it('names the fields the wine gives', () => {
    expect(lwinFields(byCode('1181812'))).toEqual(['name', 'producer', 'region', 'appellation', 'site', 'designation', 'country', 'color', 'lwin'])
  })

  it('names the site and designation the replaced wine gave', () => {
    expect(lwinFields(byCode('1100002'), byCode('1181812'))).toEqual(expect.arrayContaining(['site', 'designation']))
  })

  it('leaves out the fields the wine leaves empty', () => {
    const partial = { ...byCode('1066553'), producer: '', region: '', subRegion: '', designation: '', country: '', colour: '' }
    expect(lwinFields(partial)).toEqual(['name', 'lwin'])
  })
})

describe('appellation from LWIN', () => {
  const cases = [
    { name: 'sub-region', wine: { region: 'Burgundy', subRegion: 'Chablis' }, want: 'Chablis' },
    { name: 'no sub-region', wine: { region: 'Port', subRegion: '' }, want: '' },
    { name: 'sub-region repeating the region', wine: { region: 'Champagne', subRegion: 'Champagne' }, want: '' },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const wine = { ...byCode('1066553'), ...c.wine }
      expect(applyLwin(emptyDraft(), wine).appellation).toBe(c.want)
      expect(completeFromLwin(emptyDraft(), wine).appellation).toBe(c.want)
      expect(lwinFields(wine).includes('appellation')).toBe(c.want !== '')
    })
  }

  it('leaves out a sub-region the draft already holds as its region', () => {
    const wine = { ...byCode('1066553'), region: 'Burgundy', subRegion: 'Chablis' }
    expect(completeFromLwin({ ...emptyDraft(), region: 'chablis' }, wine)).toMatchObject({ region: 'chablis', appellation: '' })
    expect(applyLwin({ ...emptyDraft(), region: 'Chablis' }, { ...wine, region: '' })).toMatchObject({ region: 'Chablis', appellation: '' })
  })

  it('keeps the appellation of the draft when the wine has none', () => {
    expect(applyLwin({ ...emptyDraft(), appellation: 'Vinho do Porto' }, byCode('1100001')).appellation).toBe('Vinho do Porto')
  })

  it('drops a draft appellation that repeats the wine region', () => {
    const port = byCode('1100001') // region: 'Port', subRegion: ''
    expect(applyLwin({ ...emptyDraft(), appellation: 'Port' }, port)).toMatchObject({ region: 'Port', appellation: '' })
    expect(completeFromLwin({ ...emptyDraft(), appellation: 'port' }, port)).toMatchObject({ region: 'Port', appellation: '' })
    const champagne = { ...byCode('1066553'), region: 'Champagne', subRegion: 'Champagne' }
    expect(applyLwin({ ...emptyDraft(), appellation: 'Champagne' }, champagne)).toMatchObject({ region: 'Champagne', appellation: '' })
    expect(completeFromLwin({ ...emptyDraft(), appellation: 'Champagne' }, champagne)).toMatchObject({ region: 'Champagne', appellation: '' })
  })
})

describe('named village from LWIN', () => {
  const joined = { ...byCode('1066540'), region: 'Rhone', subRegion: 'Cotes du Rhone Villages Plan de Dieu', label: 'Grande Reserve', site: '' }

  it('moves a village joined to the sub-region into the site and the name', () => {
    expect(applyLwin(emptyDraft(), joined)).toMatchObject({ appellation: 'Côtes du Rhône Villages', site: 'Plan de Dieu', name: 'Plan de Dieu Grande Reserve' })
    expect(completeFromLwin(emptyDraft(), joined)).toMatchObject({ appellation: 'Côtes du Rhône Villages', site: 'Plan de Dieu' })
    expect(lwinFields(joined)).toContain('site')
  })

  it('keeps the site the label gave when the wine has none, and names it', () => {
    const wine = { ...joined, subRegion: 'Cotes du Rhone Villages' }
    const label = { ...emptyDraft(), name: 'Plan de Dieu Grande Réserve', site: 'Plan de Dieu' }
    expect(applyLwin(label, wine)).toMatchObject({ appellation: 'Cotes du Rhone Villages', site: 'Plan de Dieu', name: 'Plan de Dieu Grande Reserve' })
    expect(completeFromLwin(label, wine).site).toBe('Plan de Dieu')
  })

  it('names a site the draft gave only when its name led with it', () => {
    const wine = { ...joined, subRegion: 'Cotes du Rhone Villages' }
    expect(applyLwin({ ...emptyDraft(), name: 'Grande Réserve', site: 'Parcelle 12' }, wine)).toMatchObject({ site: 'Parcelle 12', name: 'Grande Reserve' })
  })

  it('does not repeat a site the label names in another spelling', () => {
    const wine = { ...joined, subRegion: 'Meursault Premier Cru', region: 'Burgundy', label: 'Meursault Premier Cru, Perrieres' }
    const label = { ...emptyDraft(), name: 'Les Perrières', site: 'Les Perrières' }
    expect(applyLwin(label, wine).name).toBe('Meursault Premier Cru, Perrieres')
  })

  it('keeps the draft site and the joined village when they differ', () => {
    const wine = { ...joined, region: 'Alsace', subRegion: 'Alsace Grand Cru Schlossberg', label: 'Riesling' }
    expect(applyLwin({ ...emptyDraft(), site: 'Clos X' }, wine)).toMatchObject({ appellation: 'Alsace Grand Cru Schlossberg', site: 'Clos X', name: 'Riesling' })
    expect(applyLwin({ ...emptyDraft(), site: 'schlossberg' }, wine)).toMatchObject({ appellation: 'Alsace Grand Cru', site: 'schlossberg' })
  })

  it('keeps the village in the appellation when the file gives another site', () => {
    const file = { ...emptyDraft(), site: 'Les Garrigues' }
    expect(completeFromLwin(file, joined)).toMatchObject({ appellation: 'Cotes du Rhone Villages Plan de Dieu', site: 'Les Garrigues' })
  })

  it('moves the village of a reselected wine to the site the replaced wine gave', () => {
    const fourchaume = byCode('1181812')
    const wine = { ...joined, region: 'Alsace', subRegion: 'Alsace Grand Cru Schlossberg', label: 'Riesling' }
    expect(applyLwin(applyLwin(emptyDraft(), fourchaume), wine, fourchaume)).toMatchObject({ appellation: 'Alsace Grand Cru', site: 'Schlossberg' })
  })

  it('leaves a name that already holds the site', () => {
    expect(applyLwin(emptyDraft(), byCode('1181812')).name).toBe('Chablis Premier Cru, Fourchaume')
  })
})

describe('completeFromLwin', () => {
  it('fills only empty fields', () => {
    const draft = { ...emptyDraft(), name: 'Clos', region: 'Bourgogne', designation: 'AOC', color: 'other' as const }
    expect(completeFromLwin(draft, byCode('1181812'))).toMatchObject({
      name: 'Clos',
      region: 'Bourgogne',
      site: 'Fourchaume',
      designation: 'AOC',
      country: 'France',
      color: 'white',
      lwin: '1181812',
    })
  })

  it('keeps the code a file gave', () => {
    expect(completeFromLwin({ ...emptyDraft(), lwin: '1066540' }, byCode('1066553')).lwin).toBe('1066540')
  })
})

describe('findCodes', () => {
  it('finds each code in order, null for an unknown one', () => {
    expect(findCodes(index, ['1100002', '9999999', '1066540']).map((w) => w?.label ?? null)).toEqual(['Rose', null, 'Chablis'])
    expect(findCodes(index, ['1066540', '1066553']).map((w) => w?.lwin)).toEqual(['1066540', '1066553'])
    expect(findCodes(index, [])).toEqual([])
  })
})

describe('duplicateOf', () => {
  const wines = [
    makeWine({ id: 'a', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, lwin: '1066553' }),
    makeWine({ id: 'b', name: 'Château Margaux', producer: '', vintage: 2010, lwin: null }),
  ]
  const cases: { name: string; draft: Partial<WineDraft>; want: string | undefined }[] = [
    { name: 'same code, vintage and size', draft: { name: 'other', lwin: '1066553', vintage: 2019 }, want: 'a' },
    { name: 'same code, other vintage', draft: { name: 'other', lwin: '1066553', vintage: 2020 }, want: undefined },
    { name: 'same code, other size', draft: { name: 'other', lwin: '1066553', vintage: 2019, sizeCl: 150 }, want: undefined },
    { name: 'same name ignoring accents', draft: { name: 'chateau  margaux', vintage: 2010 }, want: 'b' },
    { name: 'same name, other code', draft: { name: 'Les Clos', producer: 'Dauvissat', lwin: '1066540', vintage: 2019 }, want: undefined },
    { name: 'same name, no code', draft: { name: 'Les Clos', producer: 'Dauvissat', vintage: 2019 }, want: 'a' },
    { name: 'same name as a wine without code', draft: { name: 'Château Margaux', lwin: '1012361', vintage: 2010 }, want: 'b' },
    { name: 'nothing alike', draft: { name: 'Krug', vintage: 2010 }, want: undefined },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(duplicateOf({ ...emptyDraft(), sizeCl: 75, ...c.draft }, wines)?.id).toBe(c.want)
    })
  }

  it('prefers an uncoded wine for a draft without code', () => {
    const both = [
      makeWine({ id: 'coded', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, lwin: '1066553' }),
      makeWine({ id: 'uncoded', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, lwin: null }),
    ]
    const draft = { ...emptyDraft(), name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, sizeCl: 75 }
    expect(duplicateOf(draft, both)?.id).toBe('uncoded')
  })

  it('prefers the same code over an earlier uncoded name match', () => {
    const both = [
      makeWine({ id: 'uncoded', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, lwin: null }),
      makeWine({ id: 'coded', name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, lwin: '1066553' }),
    ]
    const draft = { ...emptyDraft(), name: 'Les Clos', producer: 'Dauvissat', vintage: 2019, sizeCl: 75, lwin: '1066553' }
    expect(duplicateOf(draft, both)?.id).toBe('coded')
  })
})

describe('fillFromCode', () => {
  const cases: { name: string; wine: { site: string; designation: string }; want: object | null }[] = [
    { name: 'fills both', wine: { site: '', designation: '' }, want: { site: 'Fourchaume', designation: 'AOP' } },
    { name: 'keeps a typed site', wine: { site: 'Vaulorent', designation: ' ' }, want: { designation: 'AOP' } },
    { name: 'nothing to fill', wine: { site: 'Vaulorent', designation: 'AOC' }, want: null },
  ]
  for (const c of cases) {
    it(c.name, () => {
      expect(fillFromCode(c.wine, byCode('1181812'))).toEqual(c.want)
    })
  }

  it('gives nothing when the wine in LWIN has neither', () => {
    expect(fillFromCode({ site: '', designation: '' }, byCode('1100002'))).toBeNull()
  })
})
