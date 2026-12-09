import { describe, expect, it } from 'vitest'
import { fold, identity, nameKey } from './text'

describe('fold', () => {
  it.each([
    ['Größe (cl)', 'grossecl'],
    ['Château Margaux', 'chateaumargaux'],
    ['  Côtes-du-Rhône  ', 'cotesdurhone'],
    ['Millésime 2020', 'millesime2020'],
  ])('folds %j to %j', (input, want) => {
    expect(fold(input)).toBe(want)
  })
})

describe('identity', () => {
  it.each([
    ['Château Margaux', 'chateau margaux'],
    ['  Côtes   du   Rhône ', 'cotes du rhone'],
    ['Aligoté', 'aligote'],
    ['Saint-Émilion', 'saint-emilion'],
  ])('normalizes %j to %j', (input, want) => {
    expect(identity(input)).toBe(want)
  })

  it('keeps non-Latin diacritics distinct', () => {
    expect(identity('は')).not.toBe(identity('ば'))
  })
})

describe('nameKey', () => {
  it('matches across case, spacing, and Latin accents', () => {
    expect(nameKey({ name: 'Château  Margaux', producer: 'Bordeaux' })).toBe(
      nameKey({ name: 'chateau margaux', producer: ' bordeaux ' }),
    )
  })
})
