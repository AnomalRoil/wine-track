import { describe, expect, it } from 'vitest'
import { audit, auditWine, type Finding } from './audit'
import { makeWine } from './testing'
import type { Wine } from './types'

const YEAR = 2026

describe('auditWine', () => {
  const cases: { name: string; wine: Partial<Wine>; others?: Partial<Wine>[]; lwin?: [string, string][]; want: Partial<Finding>[] }[] = [
    { name: 'a clean wine has no finding', wine: {}, want: [] },
    { name: 'a still wine without vintage', wine: { vintage: null }, want: [{ reason: 'vintage-missing', field: 'vintage', severity: 'low', fix: null }] },
    { name: 'a sparkling wine without vintage, which may be non-vintage', wine: { vintage: null, color: 'sparkling' }, want: [{ reason: 'vintage-missing', severity: 'low' }] },
    { name: 'a vintage in the future', wine: { vintage: 2031 }, want: [{ reason: 'vintage-implausible', current: '2031', severity: 'high' }] },
    { name: 'a vintage before 1900', wine: { vintage: 1820 }, want: [{ reason: 'vintage-implausible', current: '1820' }] },
    {
      name: 'the producer repeated in the name',
      wine: { name: 'Guigal Côte-Rôtie La Landonne', producer: 'Guigal' },
      want: [{ reason: 'producer-in-name', field: 'name', current: 'Guigal Côte-Rôtie La Landonne', fix: { name: 'Côte-Rôtie La Landonne' } }],
    },
    {
      name: 'the producer leading the name after a comma',
      wine: { name: 'GUIGAL, Côte-Rôtie', producer: 'Guigal' },
      want: [{ reason: 'producer-in-name', fix: { name: 'Côte-Rôtie' } }],
    },
    { name: 'part of the producer only', wine: { name: 'Guigal Côte-Rôtie', producer: 'E. Guigal' }, want: [] },
    {
      name: 'the producer anywhere in the name, accents and case ignored',
      wine: { name: 'Cuvée Chateau de Beaucastel Hommage', producer: 'Château de Beaucastel' },
      want: [{ reason: 'producer-in-name', fix: { name: 'Cuvée Hommage' } }],
    },
    { name: 'a name that is the producer', wine: { name: 'Château Margaux', producer: 'Château Margaux' }, want: [] },
    { name: 'a producer inside a longer word is kept', wine: { name: 'Margaux Réserve', producer: 'Marg' }, want: [] },
    {
      name: 'a village joined to its base appellation',
      wine: { appellation: 'Côtes du Rhône Villages Plan de Dieu' },
      want: [{ reason: 'village-in-appellation', field: 'appellation', fix: { appellation: 'Côtes du Rhône Villages', site: 'Plan de Dieu' } }],
    },
    {
      name: 'a village joined to its base appellation, already the site',
      wine: { appellation: 'Côtes du Rhône Villages Plan de Dieu', site: 'Plan de Dieu' },
      want: [{ reason: 'village-in-appellation', fix: { appellation: 'Côtes du Rhône Villages' } }],
    },
    {
      name: 'the site repeated in the appellation',
      wine: { appellation: 'Meursault Premier Cru Les Perrières', site: 'Les Perrières' },
      want: [{ reason: 'site-in-appellation', current: 'Meursault Premier Cru Les Perrières', fix: { appellation: 'Meursault Premier Cru' } }],
    },
    {
      name: 'a region other wines of the appellation do not give',
      wine: { appellation: 'Pauillac', region: 'Burgundy' },
      others: [
        { id: 'a', appellation: 'Pauillac', region: 'Bordeaux', name: 'A' },
        { id: 'b', appellation: 'pauillac', region: 'Bordeaux', name: 'B' },
      ],
      want: [{ reason: 'region-mismatch', field: 'region', current: 'Burgundy', fix: { region: 'Bordeaux' } }],
    },
    {
      name: 'a region one other wine disagrees with is kept',
      wine: { appellation: 'Pauillac', region: 'Burgundy' },
      others: [{ id: 'a', appellation: 'Pauillac', region: 'Bordeaux', name: 'A' }],
      want: [],
    },
    {
      name: 'an empty region the LWIN code gives',
      wine: { lwin: '1012345' },
      lwin: [['1012345', 'Bordeaux']],
      want: [{ reason: 'region-mismatch', severity: 'low', fix: { region: 'Bordeaux' } }],
    },
    {
      name: 'a region the LWIN code contradicts, with no other wine of the appellation',
      wine: { lwin: '1012345', appellation: 'Pauillac', region: 'Burgundy' },
      lwin: [['1012345', 'Bordeaux']],
      want: [{ reason: 'region-mismatch', severity: 'medium', current: 'Burgundy', fix: { region: 'Bordeaux' } }],
    },
    {
      name: 'the LWIN region wins over what other wines give',
      wine: { lwin: '1012345', appellation: 'Pauillac', region: 'bordeaux' },
      others: [
        { id: 'a', appellation: 'Pauillac', region: 'Burgundy', name: 'A' },
        { id: 'b', appellation: 'Pauillac', region: 'Burgundy', name: 'B' },
      ],
      lwin: [['1012345', 'Bordeaux']],
      want: [],
    },
    {
      name: 'a duplicate of another wine',
      wine: { name: 'Grande Réserve', producer: 'X' },
      others: [{ id: 'twin', name: 'grande reserve', producer: 'x' }],
      want: [{ reason: 'duplicate', other: 'twin' }],
    },
    { name: 'another vintage is no duplicate', wine: {}, others: [{ id: 'other', vintage: 2019 }], want: [] },
    {
      name: 'a window ending before the vintage',
      wine: { vintage: 2020, drinkFrom: 2015, drinkUntil: 2018 },
      want: [{ reason: 'window-before-vintage', field: 'window', current: '2015–2018', severity: 'high' }],
    },
    { name: 'an absurdly long window', wine: { vintage: 2020, drinkFrom: 2025, drinkUntil: 2120 }, want: [{ reason: 'window-too-long' }] },
    { name: 'a long window for a port', wine: { vintage: 2020, color: 'fortified', drinkFrom: 2030, drinkUntil: 2120 }, want: [] },
    { name: 'no color', wine: { color: 'other' }, want: [{ reason: 'color-missing', field: 'color' }] },
    {
      name: 'shares not totalling 100',
      wine: { grapes: ['Merlot', 'Cabernet Franc'], grapeShares: { Merlot: 60, 'Cabernet Franc': 30 } },
      want: [{ reason: 'shares-total', current: '90%' }],
    },
    { name: 'some shares unknown', wine: { grapes: ['Merlot', 'Cabernet Franc'], grapeShares: { Merlot: 60 } }, want: [] },
    { name: 'shares over 100', wine: { grapes: ['Merlot', 'Malbec'], grapeShares: { Merlot: 80, Malbec: 30 } }, want: [{ reason: 'shares-total', current: '110%' }] },
    { name: 'too many photos', wine: { photoIds: ['1', '2', '3', '4', '5', '6', '7'] }, want: [{ reason: 'too-many-photos', current: '7' }] },
  ]
  for (const c of cases) {
    it(c.name, () => {
      const wine = makeWine(c.wine)
      const wines = [wine, ...(c.others ?? []).map((o) => makeWine(o))]
      const got = auditWine(wine, { wines, year: YEAR, lwinRegions: new Map(c.lwin ?? []) })
      expect(got).toHaveLength(c.want.length)
      c.want.forEach((want, i) => expect(got[i]).toMatchObject(want))
    })
  }
})

it('proposes only the appellation when the site already names the village', () => {
  const wine = makeWine({ appellation: 'Côtes du Rhône Villages Plan de Dieu', site: 'Plan de Dieu' })
  expect(auditWine(wine, { wines: [wine], year: YEAR })[0].fix).toEqual({ appellation: 'Côtes du Rhône Villages' })
})

describe('audit', () => {
  it('lists only the wines with findings, by id', () => {
    const wines = [makeWine({ id: 'ok' }), makeWine({ id: 'bad', name: 'Other', vintage: 1700 })]
    const got = audit({ wines, year: YEAR })
    expect([...got.keys()]).toEqual(['bad'])
  })
})
