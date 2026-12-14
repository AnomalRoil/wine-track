import { expect } from 'vitest'
import { NO_AGING } from './aging'
import type { Movement, Tasting, Wine } from './types'

/** A minimal wine for tests; override only the fields a test cares about. */
export function makeWine(overrides: Partial<Wine> = {}): Wine {
  return {
    id: 'w1',
    name: 'Wine',
    producer: 'Producer',
    vintage: 2020,
    grapes: [],
    grapeShares: {},
    region: '',
    appellation: '',
    site: '',
    designation: '',
    country: '',
    color: 'red',
    sizeCl: 75,
    tags: [],
    lwin: null,
    wished: false,
    value: null,
    valueHistory: [],
    photoIds: [],
    drinkBy: null,
    tasteAgainOn: null,
    createdAt: 0,
    ...NO_AGING,
    ...overrides,
  }
}

export function makeMovement(overrides: Partial<Movement> = {}): Movement {
  return {
    id: 'm1',
    wineId: 'w1',
    date: '2026-01-01',
    kind: 'add',
    quantity: 1,
    cellarId: 'main',
    toCellarId: null,
    unitPrice: null,
    place: '',
    note: '',
    ...overrides,
  }
}

export function makeTasting(overrides: Partial<Tasting> = {}): Tasting {
  return { id: 't1', wineId: 'w1', date: '2026-01-01', rating: 3.5, notes: '', ...overrides }
}

export interface FakeMessage {
  stop_reason: string
  content: { type: string; [field: string]: unknown }[]
  usage?: Record<string, unknown>
}

/** Encodes `message` as the server-sent events the Messages API streams. */
export function sse(message: FakeMessage): Response {
  const usage = { input_tokens: 1, output_tokens: 1, ...message.usage }
  const events: [string, object][] = [
    ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage } }],
  ]
  message.content.forEach((block, index) => {
    if (block.type === 'text') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { ...block, text: '' } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }])
    } else if (block.type === 'server_tool_use') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { ...block, input: {} } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }])
    } else {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: block }])
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }])
  })
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage }])
  events.push(['message_stop', { type: 'message_stop' }])
  const body = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' } })
}

/** A JPEG header: SOI, an APP0 segment, then a baseline frame header. */
export function fakeJpeg(width: number, height: number, components = 3): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, components,
    ...new Array(15).fill(0),
    0xff, 0xd9,
  ])
}

function latin1(pdf: Uint8Array): string {
  return Array.from(pdf, (b) => String.fromCharCode(b)).join('')
}

/** Checks the file's cross-reference table and trailer; returns the source and its object count. */
export function checkStructure(pdf: Uint8Array): { text: string; objects: number } {
  const text = latin1(pdf)
  expect(text.startsWith('%PDF-1.4\n')).toBe(true)
  expect(text.endsWith('%%EOF\n')).toBe(true)
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1])
  expect(text.slice(startxref, startxref + 5)).toBe('xref\n')
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(text.slice(startxref))!.map(Number)
  expect(first).toBe(0)
  const entries = text.slice(startxref).split('\n').slice(2, 2 + count)
  expect(entries[0]).toBe('0000000000 65535 f\r')
  for (const [i, entry] of entries.slice(1).entries()) {
    expect(entry).toMatch(/^\d{10} 00000 n\r$/)
    const offset = Number(entry.slice(0, 10))
    expect(text.slice(offset, offset + `${i + 1} 0 obj\n`.length)).toBe(`${i + 1} 0 obj\n`)
  }
  const trailer = /trailer\n<< \/Size (\d+) \/Root (\d+) 0 R \/Info (\d+) 0 R >>\n/.exec(text)
  expect(trailer).not.toBeNull()
  expect(Number(trailer![1])).toBe(count)
  expect([...text.matchAll(/^\d+ 0 obj$/gm)]).toHaveLength(count - 1)
  for (const m of text.matchAll(/<< \/Length (\d+)[^\n]*>>\nstream\n/g)) {
    const end = m.index + m[0].length + Number(m[1])
    expect(text.slice(end, end + 10)).toBe('\nendstream')
  }
  return { text, objects: count - 1 }
}

/** A promise with its resolve and reject, for a test to settle when it chooses. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
