import { describe, expect, it } from 'vitest'
import { PdfPage, readJpeg, renderPdf, textWidth, winAnsi, wrap, type Jpeg } from './pdf'
import { checkStructure, fakeJpeg } from './testing'

describe('winAnsi', () => {
  const cases = [
    { name: 'ASCII', text: 'Barolo 2019', want: 'Barolo 2019' },
    { name: 'Latin-1 accents', text: 'Château Pétrus', want: 'Ch\xe2teau P\xe9trus' },
    { name: 'typographic quotes and dashes', text: '’“”–—…€œ', want: '\x92\x93\x94\x96\x97\x85\x80\x9c' },
    { name: 'narrow no-break space', text: '60 %', want: '60 %' },
    { name: 'letters with accents outside Latin-1', text: 'Dvořák Łódź', want: 'Dvor\xe1k L\xf3dz' },
    { name: 'line breaks', text: 'a\nb\tc', want: 'a b c' },
    { name: 'no Latin equivalent', text: '葡萄酒', want: '???' },
  ]
  it.each(cases)('$name', ({ text, want }) => {
    expect(winAnsi(text)).toBe(want)
  })
})

describe('textWidth', () => {
  it('sums the Helvetica advance widths', () => {
    // H 722, e 556, l 222, l 222, o 556 = 2278.
    expect(textWidth('Hello', 'regular', 10)).toBeCloseTo(22.78)
    // Bold: 722 + 556 + 278 + 278 + 611 = 2445.
    expect(textWidth('Hello', 'bold', 10)).toBeCloseTo(24.45)
    expect(textWidth('é', 'regular', 1000)).toBe(556)
  })
})

describe('wrap', () => {
  const cases = [
    { name: 'fits', text: 'Merlot', width: 100, want: ['Merlot'] },
    { name: 'breaks between words', text: 'aaa bbb ccc', width: textWidth('aaa bbb', 'regular', 10), want: ['aaa bbb', 'ccc'] },
    { name: 'keeps line breaks and blank lines', text: 'one\n\ntwo', width: 100, want: ['one', '', 'two'] },
    { name: 'splits a word wider than the line', text: 'abcdef', width: textWidth('abc', 'regular', 10), want: ['abc', 'def'] },
    { name: 'collapses spaces', text: '  a   b  ', width: 100, want: ['a b'] },
  ]
  it.each(cases)('$name', ({ text, width, want }) => {
    expect(wrap(text, 'regular', 10, width)).toEqual(want)
  })

  it('never makes a line wider than asked', () => {
    const text = 'Le nez arrive par vagues : cerise noire et prune mûre d’abord, puis la rose fanée, le poivre et la réglisse.'
    for (const line of wrap(text, 'bold', 9.5, 120)) expect(textWidth(line, 'bold', 9.5)).toBeLessThanOrEqual(120)
  })
})

describe('readJpeg', () => {
  it('reads the frame header after other segments', () => {
    expect(readJpeg(fakeJpeg(640, 480))).toMatchObject({ width: 640, height: 480, components: 3 })
  })

  const rejected = [
    { name: 'not a JPEG', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]) },
    { name: 'CMYK', bytes: fakeJpeg(10, 10, 4) },
    { name: 'truncated', bytes: fakeJpeg(10, 10).slice(0, 12) },
  ]
  it.each(rejected)('rejects $name', ({ bytes }) => {
    expect(readJpeg(bytes)).toBeNull()
  })
})

describe('renderPdf', () => {
  it('writes a page with a valid cross-reference table', () => {
    const page = new PdfPage()
    page.text('Château (Musar)', 40, 60, { font: 'bold', size: 20, color: [0.5, 0.2, 0.3] })
    page.roundedRect(40, 80, 200, 100, 12, [0.9, 0.9, 0.9])
    page.line(40, 200, 300, 200, 1, [0, 0, 0])
    const { text, objects } = checkStructure(renderPdf(page, 'Musar'))
    // Catalog, pages, page, two fonts, content, information.
    expect(objects).toBe(7)
    expect(text).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding')
    expect(text).toContain('(Ch\xe2teau \\(Musar\\)) Tj')
    expect(text).toContain('/Title <FEFF004D0075007300610072>')
  })

  it('embeds JPEG images with DCTDecode', () => {
    const page = new PdfPage()
    const jpeg = readJpeg(fakeJpeg(300, 400)) as Jpeg
    page.image(jpeg, 100, 100, 150, 200, 16)
    page.image(readJpeg(fakeJpeg(20, 20, 1))!, 0, 0, 10, 10)
    const { text, objects } = checkStructure(renderPdf(page, 'Photo'))
    expect(objects).toBe(9)
    expect(text).toContain('/Width 300 /Height 400 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode')
    expect(text).toContain('/ColorSpace /DeviceGray')
    expect(text).toContain('/XObject << /Im1 7 0 R /Im2 8 0 R >>')
    expect(text).toMatch(/W n 150 0 0 200 100 541\.89 cm \/Im1 Do Q/)
  })
})
