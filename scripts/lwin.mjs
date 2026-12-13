// Converts the LWIN workbook (Liv-ex, CC BY 4.0) to the app's data file; format in src/lib/lwin.ts.
// Keeps live wines and fortified wines, except mixed cases, and drops columns the app does not use.
import { StringDecoder } from 'node:string_decoder'
import { Readable } from 'node:stream'
import { createInflateRaw } from 'node:zlib'

export const FORMAT = 2

/** Raw deflate stream of `name` in a ZIP archive, read from its central directory. */
function zipEntry(zip, name) {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) throw new Error('not a ZIP file')
  let p = zip.readUInt32LE(eocd + 16)
  const count = zip.readUInt16LE(eocd + 10)
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10)
    const size = zip.readUInt32LE(p + 20)
    const nameLength = zip.readUInt16LE(p + 28)
    const skip = nameLength + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32)
    const local = zip.readUInt32LE(p + 42)
    if (zip.toString('utf8', p + 46, p + 46 + nameLength) === name) {
      if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported compression ${method}`)
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const raw = Readable.from([zip.subarray(start, start + size)])
      return method === 0 ? raw : raw.pipe(createInflateRaw())
    }
    p += 46 + skip
  }
  throw new Error(`${name} not found`)
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = (s) =>
  s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const hex = e[1] === 'x' || e[1] === 'X'
      return String.fromCodePoint(parseInt(e.slice(hex ? 2 : 1), hex ? 16 : 10))
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })

/** Yields each sheet row as { column letter: text }; the sheet uses inline strings only. */
export async function* rows(xml) {
  // One decoder for the stream: a chunk may end inside a multibyte character.
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  for await (const chunk of xml) {
    buffer += decoder.write(chunk)
    let end
    while ((end = buffer.indexOf('</row>')) >= 0) {
      const row = buffer.slice(0, end)
      buffer = buffer.slice(end + 6)
      const cells = {}
      for (const m of row.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) {
        let text = ''
        if (m[2]) {
          for (const part of m[2].matchAll(/<(?:v|t)(?:\s[^>]*)?>(.*?)<\/(?:v|t)>/gs)) {
            text += unescape(part[1])
          }
        }
        cells[m[1]] = text
      }
      yield cells
    }
  }
}

const clean = (s) => (s === undefined || s === 'NA' ? '' : s.replace(/\s+/g, ' ').trim())
const year = (s) => (/^\d{4}(\.0)?$/.test(s ?? '') ? String(parseInt(s, 10)) : '')
const excelDate = (serial) => new Date(Math.round((Number(serial) - 25569) * 86_400_000)).toISOString().slice(0, 10)

/** LWIN writes some designations without their umlauts. */
const SPELLING = { Qualitatswein: 'Qualitätswein', Pradikatswein: 'Prädikatswein' }
const designation = (s) => SPELLING[s] ?? s

/** Index of `value` in a string table that starts with the empty string. */
function table() {
  const values = ['']
  const index = new Map([['', 0]])
  return {
    values,
    id(value) {
      if (!index.has(value)) index.set(value, values.push(value) - 1)
      return index.get(value)
    },
  }
}

/** The data file built from an LWIN workbook, with its row count and latest update date. */
export async function convert(xlsx) {
  const tables = Object.fromEntries(
    ['title', 'country', 'region', 'subRegion', 'colour', 'subType', 'site', 'designation'].map((name) => [name, table()]),
  )
  const lines = []
  let date = ''
  let columns = null

  for await (const cells of rows(zipEntry(xlsx, 'xl/worksheets/sheet1.xml'))) {
    if (!columns) {
      columns = Object.fromEntries(Object.entries(cells).map(([letter, name]) => [name, letter]))
      continue
    }
    const get = (name) => cells[columns[name]]
    // Every row counts, so an update that only retires a wine still advances the date.
    const updated = get('DATE_UPDATED')
    if (updated && !Number.isNaN(Number(updated))) {
      const d = excelDate(updated)
      if (d > date) date = d
    }
    const type = get('TYPE')
    if (get('STATUS') !== 'Live' || (type !== 'Wine' && type !== 'Fortified Wine')) continue
    const rawLwin = clean(get('LWIN'))
    if (!/^\d+(\.0+)?$/.test(rawLwin)) continue
    const title = clean(get('PRODUCER_TITLE'))
    const producer = clean(get('PRODUCER_NAME'))
    const display = clean(get('DISPLAY_NAME'))
    const prefix = `${[title, producer].filter(Boolean).join(' ')}, `
    const label = display.toLowerCase().startsWith(prefix.toLowerCase()) ? display.slice(prefix.length) : display
    // Mixed cases are sold as one lot, never stored as a bottle.
    if (/\b(assortment|mixed) case\b/i.test(label)) continue
    const subType = clean(get('SUB_TYPE')) || (type === 'Fortified Wine' ? 'Fortified' : '')
    lines.push(
      [
        String(parseInt(rawLwin, 10)).padStart(7, '0'),
        tables.title.id(title),
        producer,
        label,
        tables.country.id(clean(get('COUNTRY'))),
        tables.region.id(clean(get('REGION'))),
        tables.subRegion.id(clean(get('SUB_REGION'))),
        tables.colour.id(clean(get('COLOUR'))),
        tables.subType.id(subType),
        year(get('FIRST_VINTAGE')),
        year(get('FINAL_VINTAGE')),
        tables.site.id(clean(get('SITE'))),
        tables.designation.id(designation(clean(get('DESIGNATION')))),
      ].join('\t'),
    )
  }
  const header = JSON.stringify({ format: FORMAT, tables: Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, t.values])) })
  return { text: `${header}\n${lines.join('\n')}\n`, rows: lines.length, date }
}
