import { describe, expect, it } from 'vitest'
import { NO_AGING } from './aging'
import { decodePhotos, encodeBackup, parseBackup, serializeBackup } from './backup'
import { computeStock, tastedOnly } from './stock'
import { emptySheet } from './tasting'
import { makeMovement, makeTasting, makeWine } from './testing'
import type { Tasting } from './types'

const wine = makeWine({
  id: 'w1',
  name: 'Chablis',
  region: 'Burgundy',
  appellation: 'Chablis Premier Cru',
  site: 'Montmains',
  designation: 'AOC',
  photoIds: ['p1'],
  grapes: ['Chardonnay', 'Aligoté'],
  grapeShares: { Chardonnay: 87.5, 'Aligoté': 12.5 },
  tags: ['Fish'],
  lwin: '1066540',
  value: 30,
  valueHistory: [
    { date: '2026-08-20', value: 25 },
    { date: '2026-08-25', value: null },
    { date: '2026-08-28', value: 30 },
  ],
  drinkFrom: 2024,
  peakUntil: 2030,
  servingMinC: 10,
  servingMaxC: 12,
  decantMinutes: 0,
  profile: { body: 4, tannin: 0, sweetness: 1, acidity: 8, fizz: 0 },
  windowSource: { kind: 'producer', url: 'https://domaine.example/chablis' },
})
/** `wine` as backups up to version 3 hold it, with a single photo. */
const { photoIds: _, ...unlisted } = wine
const oldWine = { ...unlisted, photoId: 'p1' }
const tasting: Tasting = { id: 't1', wineId: 'w1', date: '2026-08-28', rating: 4.5, notes: 'minerality' }
const photo = { id: 'p1', mediaType: 'image/jpeg', data: 'AAAA' }

describe('backup', () => {
  it('roundtrips every feature through serialize and parse', () => {
    const detailed = makeTasting({ id: 't2', sheet: { ...emptySheet(), photoIds: ['p2'], aromas: ['plum'] } })
    const tastingPhoto = { id: 'p2', mediaType: 'image/jpeg', data: 'BBBB' }
    const data = {
      wines: [wine],
      tastings: [tasting, detailed],
      cellars: [{ id: 'main', name: '', position: 0, storage: { temperature: 'cool', light: 'bright' } }],
      movements: [makeMovement({ unitPrice: 12.5, place: 'Lavinia' })],
      racks: [{ id: 'r1', cellarId: 'main', name: 'Left wall', columns: 6, rows: 4, depth: 2, layout: 'diamond-left' as const, position: 0 }],
      placements: [{ id: 'r1/1/0/2', rackId: 'r1', layer: 1, row: 0, column: 2, wineId: 'w1' }],
    }
    const parsed = parseBackup(serializeBackup(data, [photo, tastingPhoto], '2026-08-28T10:00:00Z'))
    expect(parsed).toEqual({ app: 'wine-track', version: 5, exportedAt: '2026-08-28T10:00:00Z', ...data, photos: [photo, tastingPhoto] })
  })

  it('keeps a tasted-only wine tasted only, with its photos, through a round trip', () => {
    const labels = [
      { id: 'front', mediaType: 'image/jpeg', data: 'CCCC' },
      { id: 'back', mediaType: 'image/jpeg', data: 'DDDD' },
      { id: 'glass', mediaType: 'image/jpeg', data: 'EEEE' },
    ]
    const data = {
      wines: [wine, makeWine({ id: 'w2', photoIds: ['front', 'back'] })],
      tastings: [makeTasting({ id: 't2', wineId: 'w2', sheet: { ...emptySheet(), photoIds: ['glass'] } })],
      cellars: [{ id: 'main', name: '', position: 0, storage: {} }],
      movements: [makeMovement()],
      racks: [],
      placements: [],
    }
    const parsed = parseBackup(serializeBackup(data, labels, '2026-12-12T10:00:00Z'))!
    expect(parsed).toEqual({ app: 'wine-track', version: 5, exportedAt: '2026-12-12T10:00:00Z', ...data, photos: labels })
    expect([...tastedOnly(computeStock(parsed.movements), parsed.tastings)]).toEqual(['w2'])
  })

  it('fills aging fields, grape shares and the LWIN missing from an older version 2 backup', () => {
    const { drinkFrom, peakFrom, peakUntil, drinkUntil, servingMinC, servingMaxC, decantMinutes, profile, windowSource, lwin, grapeShares, ...older } = oldWine
    const json = JSON.stringify({
      app: 'wine-track',
      version: 2,
      exportedAt: '',
      wines: [older],
      tastings: [],
      cellars: [{ id: 'main', name: '', position: 0 }],
      movements: [],
      photos: [],
    })
    expect(parseBackup(json)?.wines).toEqual([{ ...wine, ...NO_AGING, lwin: null, grapeShares: {} }])
  })

  it('gives movements from an older version 2 backup an empty purchase place', () => {
    const { place, ...older } = makeMovement({ unitPrice: 12.5 })
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [older], photos: [] })
    expect(parseBackup(json)?.movements).toEqual([makeMovement({ unitPrice: 12.5 })])
  })

  it('gives wines from a backup made before sites and designations none', () => {
    const { site, designation, ...older } = wine
    const json = JSON.stringify({ app: 'wine-track', version: 4, exportedAt: '', wines: [older], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect([site, designation]).not.toContain('')
    expect(parseBackup(json)?.wines).toEqual([{ ...wine, site: '', designation: '' }])
  })

  it('gives wines from a backup made before appellations no appellation', () => {
    const { appellation, ...older } = oldWine
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [older], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect(appellation).not.toBe('')
    expect(parseBackup(json)?.wines).toEqual([{ ...wine, appellation: '' }])
  })

  it('reads a version 2 backup made before window sources existed', () => {
    const { windowSource, ...older } = oldWine
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [older], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect(parseBackup(json)?.wines).toEqual([{ ...wine, windowSource: null }])
  })

  it.each(['javascript:alert(1)', 'domaine.example/chablis'])('drops a window source link that is not a web address: %s', (url) => {
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [{ ...oldWine, windowSource: { kind: 'producer', url } }], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect(parseBackup(json)?.wines[0].windowSource).toEqual({ kind: 'producer', url: null })
  })

  it('rejects a window source of an unknown kind', () => {
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [{ ...oldWine, windowSource: { kind: 'oracle', url: null } }], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect(parseBackup(json)).toBeNull()
  })

  it('reads a version 2 backup made before racks existed', () => {
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [oldWine], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    const parsed = parseBackup(json)
    expect(parsed?.racks).toEqual([])
    expect(parsed?.placements).toEqual([])
  })

  it('turns version 2 racks upside down, keeping bottles and shifted rows where they were drawn', () => {
    const rack = { cellarId: 'main', name: '', columns: 3, depth: 1, position: 0 }
    const racks = [
      { ...rack, id: 'four', rows: 4, layout: 'diamond' },
      { ...rack, id: 'five', rows: 5, layout: 'diamond' },
      { ...rack, id: 'flat', rows: 2, layout: 'lying' },
    ]
    const at = (rackId: string, row: number, column: number) => ({ id: `${rackId}/0/${row}/${column}`, rackId, layer: 0, row, column, wineId: 'w1' })
    const placements = [at('four', 0, 1), at('four', 3, 0), at('five', 0, 2), at('five', 4, 0), at('flat', 1, 1)]
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [oldWine], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], racks, placements, photos: [] })
    const parsed = parseBackup(json)
    expect(parsed?.version).toBe(5)
    expect(parsed?.racks.map((r) => r.layout)).toEqual(['diamond-left', 'diamond-right', 'lying'])
    expect(parsed?.placements).toEqual([at('four', 3, 1), at('four', 0, 0), at('five', 4, 2), at('five', 0, 0), at('flat', 0, 1)])
  })

  it('rejects the legacy diamond layout in a version 3 backup', () => {
    const racks = [{ id: 'r', cellarId: 'main', name: '', columns: 1, rows: 1, depth: 1, layout: 'diamond', position: 0 }]
    const json = JSON.stringify({ app: 'wine-track', version: 3, exportedAt: '', wines: [], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], racks, photos: [] })
    expect(parseBackup(json)).toBeNull()
  })

  it('upgrades a version 1 backup, turning stock counters into additions', () => {
    const v1Wine = {
      id: 'w1',
      name: 'Chablis',
      producer: 'Dauvissat',
      vintage: 2020,
      grapes: ['Chardonnay'],
      region: 'Chablis',
      country: 'France',
      color: 'white',
      photoId: null,
      bottlesOwned: 3,
      drinkBy: null,
      tasteAgainOn: null,
      createdAt: Date.UTC(2026, 7, 28),
    }
    const json = JSON.stringify({ app: 'wine-track', version: 1, exportedAt: '', wines: [v1Wine, { ...v1Wine, id: 'w2', bottlesOwned: 0 }], tastings: [tasting], photos: [] })
    const parsed = parseBackup(json)
    expect(parsed?.version).toBe(5)
    expect(parsed?.cellars).toEqual([{ id: 'main', name: '', position: 0, storage: {} }])
    expect(parsed?.wines.map((w) => [w.id, w.appellation, w.sizeCl, w.tags, w.wished, w.value, w.drinkFrom, w.profile])).toEqual([
      ['w1', '', 75, [], false, null, null, null],
      ['w2', '', 75, [], false, null, null, null],
    ])
    expect(parsed?.wines[0]).not.toHaveProperty('bottlesOwned')
    expect(parsed?.wines[0].grapeShares).toEqual({})
    expect(parsed?.movements).toEqual([
      makeMovement({ id: 'w1-v1', wineId: 'w1', date: '2026-08-28', quantity: 3, cellarId: 'main' }),
    ])
    expect(parsed?.tastings).toEqual([tasting])
    expect([parsed?.racks, parsed?.placements]).toEqual([[], []])
  })

  function v2(tastings: unknown[]): string {
    return JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [], tastings, cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
  }

  it('roundtrips a detailed tasting sheet', () => {
    const detailed = makeTasting({ sheet: { ...emptySheet(), people: ['Ana'], photoIds: ['p2'], shade: 'ruby', aromas: ['cork', 'plum'], tannin: 'high' } })
    expect(parseBackup(v2([detailed]))?.tastings).toEqual([detailed])
  })

  it('fills fields missing from an older tasting sheet', () => {
    const parsed = parseBackup(v2([{ ...makeTasting(), sheet: { place: 'Lyon' } }]))
    expect(parsed?.tastings).toEqual([makeTasting({ sheet: { ...emptySheet(), place: 'Lyon' } })])
  })

  it('drops an empty tasting sheet', () => {
    expect(parseBackup(v2([{ ...makeTasting(), sheet: {} }]))?.tastings).toEqual([makeTasting()])
  })

  it('rejects an unknown tasting answer', () => {
    expect(parseBackup(v2([{ ...makeTasting(), sheet: { acidity: 'extreme' } }]))).toBeNull()
  })

  it('gives cellars from older version 2 backups an empty storage checklist', () => {
    const json = JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [], tastings: [], cellars: [{ id: 'main', name: '', position: 0 }], movements: [], photos: [] })
    expect(parseBackup(json)?.cellars).toEqual([{ id: 'main', name: '', position: 0, storage: {} }])
  })

  it('normalizes out-of-range and dangling grape shares in v2 and v3 backups', () => {
    const dirtyWine = { ...oldWine, grapes: ['Chardonnay'], grapeShares: { Chardonnay: 80, Syrah: 20, Merlot: 0 } }
    for (const version of [2, 3] as const) {
      const json = JSON.stringify({
        app: 'wine-track',
        version,
        exportedAt: '',
        wines: [dirtyWine],
        tastings: [],
        cellars: [{ id: 'main', name: '', position: 0 }],
        movements: [],
        photos: [],
      })
      expect(parseBackup(json)?.wines[0].grapeShares).toEqual({ Chardonnay: 80 })
    }
  })

  it('turns the single photo of a version 3 backup into a list', () => {
    const json = JSON.stringify({
      app: 'wine-track',
      version: 3,
      exportedAt: '',
      wines: [oldWine, { ...oldWine, id: 'w2', photoId: null }],
      tastings: [],
      cellars: [{ id: 'main', name: '', position: 0 }],
      movements: [],
      photos: [photo],
    })
    const parsed = parseBackup(json)
    expect(parsed?.version).toBe(5)
    expect(parsed?.wines.map((w) => w.photoIds)).toEqual([['p1'], []])
    expect(parsed?.wines[0]).not.toHaveProperty('photoId')
    expect(parsed?.photos).toEqual([photo])
  })

  it('turns the single photo of a version 1 backup into a list', () => {
    const v1Wine = { ...oldWine, bottlesOwned: 0 }
    const json = JSON.stringify({ app: 'wine-track', version: 1, exportedAt: '', wines: [v1Wine], tastings: [], photos: [photo] })
    expect(parseBackup(json)?.wines[0].photoIds).toEqual(['p1'])
  })

  it('roundtrips several photos, an original and its crop', async () => {
    const crop = { x: 0.1, y: 0.2, width: 0.5, height: 0.6, rotation: 90 as const }
    const photos = [
      { id: 'p1', blob: new Blob(['cropped'], { type: 'image/jpeg' }), thumb: new Blob(['thumb']), original: new Blob(['full'], { type: 'image/png' }), crop },
      { id: 'p3', blob: new Blob(['back'], { type: 'image/jpeg' }) },
    ]
    const data = { wines: [{ ...wine, photoIds: ['p1', 'p3'] }], tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }
    const encode = async (blob: Blob) => btoa(await blob.text())
    const parsed = parseBackup(await encodeBackup(data, photos, encode, ''))!
    expect(parsed.wines[0].photoIds).toEqual(['p1', 'p3'])
    expect(parsed.photos).toEqual([
      { id: 'p1', mediaType: 'image/jpeg', data: btoa('cropped'), original: { mediaType: 'image/png', data: btoa('full') }, crop },
      { id: 'p3', mediaType: 'image/jpeg', data: btoa('back') },
    ])

    const decoded = decodePhotos(parsed.photos, (data, type) => new Blob([atob(data)], { type }))
    expect(await Promise.all(decoded.map((p) => p.blob.text()))).toEqual(['cropped', 'back'])
    expect(decoded[0].crop).toEqual(crop)
    expect(await decoded[0].original?.text()).toBe('full')
    expect(decoded[1]).not.toHaveProperty('original')
  })

  it('roundtrips the text read on photos, empty text included', async () => {
    const photos = [
      { id: 'p1', blob: new Blob(['front'], { type: 'image/jpeg' }), text: 'Château Musar\nBekaa Valley' },
      { id: 'p2', blob: new Blob(['back'], { type: 'image/jpeg' }), text: '' },
      { id: 'p3', blob: new Blob(['side'], { type: 'image/jpeg' }) },
    ]
    const data = { wines: [{ ...wine, photoIds: ['p1', 'p2', 'p3'] }], tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }
    const parsed = parseBackup(await encodeBackup(data, photos, async (blob) => btoa(await blob.text()), ''))!
    expect(parsed.photos.map((p) => p.text)).toEqual(['Château Musar\nBekaa Valley', '', undefined])
    const decoded = decodePhotos(parsed.photos, (data, type) => new Blob([atob(data)], { type }))
    expect(decoded.map((p) => p.text)).toEqual(['Château Musar\nBekaa Valley', '', undefined])
    expect(decoded[2]).not.toHaveProperty('text')
  })

  it('imports a version 4 backup with the photo text absent', () => {
    const data = { wines: [wine], tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }
    const parsed = parseBackup(JSON.stringify({ app: 'wine-track', version: 4, exportedAt: '', ...data, photos: [{ ...photo, text: 'ignored' }] }))
    expect(parsed?.version).toBe(5)
    expect(parsed?.photos).toEqual([photo])
  })

  it('imports a version 5 backup with neither sites, designations nor photo texts', () => {
    const { site: _site, designation: _designation, ...older } = wine
    const data = { tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }
    const parsed = parseBackup(JSON.stringify({ app: 'wine-track', version: 5, exportedAt: '', wines: [older], ...data, photos: [photo] }))
    expect(parsed?.wines).toEqual([{ ...wine, site: '', designation: '' }])
    expect(parsed?.photos).toEqual([photo])
  })

  // A minimum-size rectangle dragged against the top edge left y at -1.4e-17 before fitCrop.
  it('exports and imports a crop stored off by a rounding error', async () => {
    const crop = { x: 0, y: -1.3877787807814457e-17, width: 1, height: 0.05, rotation: 0 as const }
    const photos = [{ id: 'p1', blob: new Blob(['cropped'], { type: 'image/jpeg' }), original: new Blob(['full'], { type: 'image/jpeg' }), crop }]
    const data = { wines: [{ ...wine, photoIds: ['p1'] }], tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }
    const parsed = parseBackup(await encodeBackup(data, photos, async (blob) => btoa(await blob.text()), ''))
    expect(parsed?.photos[0].crop).toEqual({ ...crop, y: 0 })

    const original = { mediaType: 'image/jpeg', data: 'AAAA' }
    const exported = parseBackup(serializeBackup(data, [{ ...photo, original, crop }], ''))!
    expect(decodePhotos(exported.photos, (_, type) => new Blob([], { type }))[0].crop).toEqual({ ...crop, y: 0 })
  })

  it('drops a crop whose original is missing', () => {
    const decoded = decodePhotos([{ id: 'p1', mediaType: 'image/jpeg', data: 'AAAA', crop: { x: 0, y: 0, width: 1, height: 1, rotation: 90 } }], (_, type) => new Blob([], { type }))
    expect(decoded).toEqual([{ id: 'p1', blob: expect.any(Blob) }])
  })

  it.each([
    ['outside the image', { x: 0.6, y: 0, width: 0.5, height: 1, rotation: 0 }],
    ['of an odd angle', { x: 0, y: 0, width: 1, height: 1, rotation: 45 }],
    ['of no width', { x: 0, y: 0, width: 0, height: 1, rotation: 0 }],
  ])('rejects a crop %s', (_, crop) => {
    const original = { mediaType: 'image/jpeg', data: 'AAAA' }
    const json = serializeBackup({ wines: [], tastings: [], cellars: [{ id: 'main', name: '', position: 0, storage: {} }], movements: [], racks: [], placements: [] }, [{ ...photo, original, crop } as never], '')
    expect(parseBackup(json)).toBeNull()
  })

  const invalid: { name: string; json: string }[] = [
    { name: 'oversized drinking year', json: JSON.stringify({ app: 'wine-track', version: 2, exportedAt: '', wines: [{ ...oldWine, drinkUntil: 1_000_000_000 }], tastings: [], cellars: [{ id: 'a', name: '', position: 0 }], movements: [], photos: [] }) },
    { name: 'not JSON', json: 'not json {' },
    { name: 'foreign JSON', json: '{"foo": "bar"}' },
    { name: 'wrong app', json: '{"app":"other","version":2,"exportedAt":"","wines":[],"tastings":[],"cellars":[{"id":"a","name":"","position":0}],"movements":[],"photos":[]}' },
    { name: 'unknown version', json: '{"app":"wine-track","version":6,"exportedAt":"","wines":[],"tastings":[],"photos":[]}' },
    { name: 'no cellar', json: '{"app":"wine-track","version":2,"exportedAt":"","wines":[],"tastings":[],"cellars":[],"movements":[],"photos":[]}' },
    { name: 'placement id not matching its slot', json: '{"app":"wine-track","version":2,"exportedAt":"","wines":[],"tastings":[],"cellars":[{"id":"a","name":"","position":0}],"movements":[],"racks":[],"placements":[{"id":"x","rackId":"r","layer":0,"row":0,"column":0,"wineId":"w"}],"photos":[]}' },
    { name: 'rack too wide', json: '{"app":"wine-track","version":2,"exportedAt":"","wines":[],"tastings":[],"cellars":[{"id":"a","name":"","position":0}],"movements":[],"racks":[{"id":"r","cellarId":"a","name":"","columns":99,"rows":1,"depth":1,"layout":"lying","position":0}],"photos":[]}' },
    { name: 'malformed wine', json: '{"app":"wine-track","version":1,"exportedAt":"","wines":[{"id":1}],"tastings":[],"photos":[]}' },
  ]
  for (const c of invalid) {
    it(`rejects ${c.name}`, () => {
      expect(parseBackup(c.json)).toBeNull()
    })
  }
})
