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
