import { describe, expect, it } from 'vitest'
import { appendPhotos, makeCover, MAX_PHOTOS, replacePhoto, sameIds } from './photos'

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
    { name: 'appends to an empty list', ids: [], added: ['a'], want: ['a'] },
    { name: 'appends after the cover', ids: ['a'], added: ['b', 'c'], want: ['a', 'b', 'c'] },
    { name: 'drops what does not fit', ids: six.slice(0, 5), added: ['a', 'b'], want: [...six.slice(0, 5), 'a'] },
    { name: 'adds nothing to a full list', ids: six, added: ['a'], want: six },
    { name: 'skips ids already there', ids: ['a'], added: ['a', 'b'], want: ['a', 'b'] },
  ]
  for (const c of cases) it(c.name, () => expect(appendPhotos(c.ids, c.added)).toEqual(c.want))

  it('never drops photos a list already holds past the limit', () => {
    const many = [...six, '7']
    expect(appendPhotos(many, ['a'])).toEqual(many)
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
