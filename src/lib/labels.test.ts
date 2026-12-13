import { beforeEach, describe, expect, it } from 'vitest'
import { NO_AGING } from './aging'
import { shownProducer, wineLabel, wineLines, windowText } from './labels'
import { settings } from './settings.svelte'
import type { Aging } from './types'

beforeEach(() => {
  settings.locale = 'en'
})

describe('windowText', () => {
  const cases: { name: string; aging: Partial<Aging>; unit: 'C' | 'F'; want: string }[] = [
    { name: 'nothing', aging: {}, unit: 'C', want: '' },
    {
      name: 'everything',
      aging: { drinkFrom: 2024, peakFrom: 2026, peakUntil: 2030, drinkUntil: 2035, servingMinC: 14, servingMaxC: 16, decantMinutes: 30 },
      unit: 'C',
      want: '2024–2035 · peak 2026–2030 · 14–16 °C · Decant 30 min',
    },
    { name: 'peak only', aging: { peakFrom: 2026, peakUntil: 2030 }, unit: 'C', want: 'peak 2026–2030' },
    { name: 'peak without drinking bounds', aging: { peakFrom: 2028, peakUntil: 2035 }, unit: 'C', want: 'peak 2028–2035' },
    { name: 'peak with drinking bounds', aging: { drinkFrom: 2028, peakFrom: 2028, peakUntil: 2035, drinkUntil: 2035 }, unit: 'C', want: '2028–2035 · peak 2028–2035' },
    { name: 'open end', aging: { drinkFrom: 2024 }, unit: 'C', want: '2024–…' },
    { name: 'no decanting', aging: { decantMinutes: 0 }, unit: 'C', want: 'No decanting' },
    { name: 'serving in Fahrenheit', aging: { servingMinC: 14, servingMaxC: 16 }, unit: 'F', want: '57–61 °F' },
  ]
  it.each(cases)('$name', ({ aging, unit, want }) => {
    expect(windowText({ ...NO_AGING, ...aging }, unit)).toBe(want)
  })
})

describe('wineLines and wineLabel', () => {
  const cases = [
    { name: 'producer and name', wine: { name: 'Red', producer: 'Château Musar', vintage: 2015 }, lines: { name: 'Red', detail: 'Château Musar · 2015' }, label: 'Red 2015 · Château Musar' },
    { name: 'no name', wine: { name: '', producer: 'Domaine Tempier', vintage: 2020 }, lines: { name: 'Domaine Tempier', detail: '2020' }, label: 'Domaine Tempier 2020' },
    { name: 'no producer', wine: { name: 'Margaux', producer: '', vintage: null }, lines: { name: 'Margaux', detail: '' }, label: 'Margaux' },
    { name: 'name contains the producer', wine: { name: 'Chateau Musar Red', producer: 'Château  Musar', vintage: null }, lines: { name: 'Chateau Musar Red', detail: '' }, label: 'Chateau Musar Red' },
    { name: 'non-vintage', wine: { name: 'Brut', producer: 'Krug', vintage: null }, lines: { name: 'Brut', detail: 'Krug' }, label: 'Brut · Krug' },
    { name: 'producer inside a word of the name', wine: { name: 'Cuvée Lotti', producer: 'Ott', vintage: 2019 }, lines: { name: 'Cuvée Lotti', detail: 'Ott · 2019' }, label: 'Cuvée Lotti 2019 · Ott' },
    { name: 'name contains the producer after punctuation', wine: { name: 'Musar, Château Musar Red', producer: 'château musar', vintage: 2015 }, lines: { name: 'Musar, Château Musar Red', detail: '2015' }, label: 'Musar, Château Musar Red 2015' },
  ]
  it.each(cases)('$name', ({ wine, lines, label }) => {
    expect(wineLines(wine)).toEqual(lines)
    expect(wineLabel(wine)).toBe(label)
  })
})

describe('shownProducer', () => {
  const cases = [
    { name: 'distinct producer', wine: { name: 'Red', producer: 'Château Musar', vintage: null }, want: 'Château Musar' },
    { name: 'producer as whole words of the name', wine: { name: 'Domaine Ott Rosé', producer: 'Ott', vintage: null }, want: '' },
    { name: 'producer only inside a word', wine: { name: 'Les Rochers', producer: 'Roc', vintage: null }, want: 'Roc' },
    { name: 'unnamed wine', wine: { name: '', producer: 'Krug', vintage: null }, want: '' },
  ]
  it.each(cases)('$name', ({ wine, want }) => {
    expect(shownProducer(wine)).toBe(want)
  })
})
