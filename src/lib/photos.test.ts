import { describe, expect, it } from 'vitest'
import type { Data } from './db'
import { appendPhotos, limitPhotos, makeCover, MAX_PHOTOS, replacePhoto, sameIds } from './photos'
import { emptySheet } from './tasting'
import { makeTasting, makeWine } from './testing'
import type { Tasting, Wine } from './types'

describe('makeCover', () => {
  const cases = [
    { name: 'moves the photo first', ids: ['a', 'b', 'c'], id: 'c', want: ['c', 'a', 'b'] },
    { name: 'keeps the cover first', ids: ['a', 'b'], id: 'a', want: ['a', 'b'] },
    { name: 'ignores an unknown photo', ids: ['a', 'b'], id: 'x', want: ['a', 'b'] },
  ]
  for (const c of cases) it(c.name, () => expect(makeCover(c.ids, c.id)).toEqual(c.want))
})

describe('appendPhotos', () => {
  const six = ['1', '2', '3', '4', '5', '6']
  const cases = [
    { name: 'appends to an empty list', ids: [], added: ['a'], want: ['a'], dropped: [] },
    { name: 'appends after the cover', ids: ['a'], added: ['b', 'c'], want: ['a', 'b', 'c'], dropped: [] },
    { name: 'fills up to the limit', ids: six.slice(0, 4), added: ['a', 'b'], want: [...six.slice(0, 4), 'a', 'b'], dropped: [] },
    { name: 'drops what does not fit, in order', ids: six.slice(0, 5), added: ['a', 'b', 'c'], want: [...six.slice(0, 5), 'a'], dropped: ['b', 'c'] },
    { name: 'adds nothing to a full list', ids: six, added: ['a'], want: six, dropped: ['a'] },
    { name: 'keeps the first of a longer list', ids: [], added: [...six, '7', '8'], want: six, dropped: ['7', '8'] },
    { name: 'skips ids already there', ids: ['a'], added: ['a', 'b'], want: ['a', 'b'], dropped: [] },
    { name: 'skips repeated ids', ids: six.slice(0, 5), added: ['a', 'a', 'b'], want: [...six.slice(0, 5), 'a'], dropped: ['b'] },
    { name: 'does not count a full list\'s own photos', ids: six, added: ['1', '6'], want: six, dropped: [] },
  ]
  for (const c of cases) it(c.name, () => expect(appendPhotos(c.ids, c.added)).toEqual({ ids: c.want, dropped: c.dropped }))

  it('never drops photos a list already holds past the limit', () => {
    const many = [...six, '7']
    expect(appendPhotos(many, ['a'])).toEqual({ ids: many, dropped: ['a'] })
    expect(MAX_PHOTOS).toBe(6)
  })
})

it('replacePhoto keeps the position', () => {
  expect(replacePhoto(['a', 'b', 'c'], 'b', 'x')).toEqual(['a', 'x', 'c'])
})

it('sameIds compares order', () => {
  expect(sameIds(['a', 'b'], ['a', 'b'])).toBe(true)
  expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(false)
  expect(sameIds(['a'], ['a', 'b'])).toBe(false)
})

describe('limitPhotos', () => {
  const data = (wines: Wine[], tastings: Tasting[] = []): Data => ({ wines, tastings, cellars: [], movements: [], racks: [], placements: [] })
  const photo = (id: string) => ({ id, blob: new Blob() })
  const eight = ['1', '2', '3', '4', '5', '6', '7', '8']

  it('keeps wines within the limit as they are', () => {
    const backup = data([makeWine({ photoIds: eight.slice(0, 6) })])
    const photos = eight.slice(0, 6).map(photo)
    expect(limitPhotos(backup, photos)).toEqual({ data: backup, photos, dropped: 0 })
  })

  it('keeps the first photos of a wine over the limit and drops the images of the others', () => {
    const backup = data([makeWine({ photoIds: eight }), makeWine({ id: 'w2', photoIds: ['a'] })])
    const limited = limitPhotos(backup, [...eight, 'a'].map(photo))
    expect(limited.data.wines.map((w) => w.photoIds)).toEqual([eight.slice(0, 6), ['a']])
    expect(limited.photos.map((p) => p.id)).toEqual([...eight.slice(0, 6), 'a'])
    expect(limited.dropped).toBe(2)
  })

  it('keeps the image of a cut photo a tasting still shows', () => {
    const backup = data([makeWine({ photoIds: eight })], [makeTasting({ sheet: { ...emptySheet(), photoIds: ['8'] } })])
    const limited = limitPhotos(backup, eight.map(photo))
    expect(limited.photos.map((p) => p.id)).toEqual(eight.filter((id) => id !== '7'))
    expect(limited.dropped).toBe(2)
  })
})
