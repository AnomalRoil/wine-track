import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ask, describeBlock, webSearchTool } from './ai'
import { calls, clearCalls } from './diagnostics.svelte'
import { retryable } from './checkRun'
import { sse } from './testing'

describe('ask auth trimming', () => {
  const fetchMock = vi.fn<typeof fetch>()
  const schema = z.object({ ok: z.boolean() })

  beforeEach(() => {
    fetchMock.mockReset()
    clearCalls()
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('treats whitespace-only apiKey as no-key without calling out', async () => {
    const result = await ask({
      task: 'grapes',
      auth: { apiKey: '   \t\n ', workspaceId: '' },
      model: 'claude-sonnet-5-5',
      content: 'hi',
      schema,
      maxTokens: 100,
      timeoutMs: 10_000,
    })
    expect(result).toEqual({ ok: false, kind: 'no-key' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })

  it('trims apiKey and workspaceId before sending headers', async () => {
    fetchMock.mockResolvedValue(sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }] }))
    const result = await ask({
      task: 'grapes',
      auth: { apiKey: '  sk-test  ', workspaceId: '  ws-123  ' },
      model: 'claude-sonnet-5-5',
      content: 'hi',
      schema,
      maxTokens: 100,
      timeoutMs: 10_000,
    })
    expect(result).toEqual({ ok: true, data: { ok: true } })
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers)
    expect(headers.get('x-api-key')).toBe('sk-test')
    expect(headers.get('anthropic-workspace-id')).toBe('ws-123')
  })

  it('omits anthropic-workspace-id when workspaceId is whitespace-only', async () => {
    fetchMock.mockResolvedValue(sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }] }))
    await ask({
      task: 'grapes',
      auth: { apiKey: ' sk-test ', workspaceId: '   ' },
      model: 'claude-sonnet-5-5',
      content: 'hi',
      schema,
      maxTokens: 100,
      timeoutMs: 10_000,
    })
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers)
    expect(headers.get('anthropic-workspace-id')).toBeNull()
  })

  it('sends the shared instructions as a cached system prompt, and none without them', async () => {
    fetchMock.mockImplementation(async () => sse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"ok":true}' }] }))
    const base = { task: 'grapes' as const, auth: { apiKey: 'sk-test', workspaceId: '' }, model: 'claude-sonnet-5-5' as const, content: 'hi', schema, maxTokens: 100, timeoutMs: 10_000 }
    await ask({ ...base, system: 'rules' })
    await ask(base)
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)))
    expect(bodies[0].system).toEqual([{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }])
    expect(bodies[1].system).toBeUndefined()
  })

  it('reads an overload or rate limit sent mid-stream as one, so a check retries it', async () => {
    const streamed = (type: string) =>
      new Response(
        `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })}\n\n` +
          `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type, message: 'Overloaded' } })}\n\n`,
        { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' } },
      )
    const base = { task: 'check' as const, auth: { apiKey: 'sk-test', workspaceId: '' }, model: 'claude-sonnet-5-5' as const, content: 'hi', schema, maxTokens: 100, timeoutMs: 10_000 }
    fetchMock.mockImplementation(async () => streamed('overloaded_error'))
    const overloaded = await ask(base)
    expect(overloaded).toMatchObject({ ok: false, kind: 'error' })
    expect(retryable(overloaded)).toBe(true)
    fetchMock.mockImplementation(async () => streamed('rate_limit_error'))
    expect(await ask(base)).toMatchObject({ ok: false, kind: 'rate-limit' })
  })

  it('stops the request when the caller aborts it', async () => {
    fetchMock.mockImplementation(
      (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    )
    const controller = new AbortController()
    const result = ask({ task: 'label', auth: { apiKey: 'sk-test', workspaceId: '' }, model: 'claude-sonnet-5-5', content: 'hi', schema, maxTokens: 100, timeoutMs: 10_000, signal: controller.signal })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    controller.abort()
    expect(await result).toMatchObject({ ok: false })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('webSearchTool', () => {
  it('picks basic web search for Haiku 5.5 and dynamic filtering for Sonnet/Opus', () => {
    expect(webSearchTool('claude-haiku-5-5', 3)).toEqual({ type: 'web_search_20250305', name: 'web_search', max_uses: 3 })
    expect(webSearchTool('claude-sonnet-5-5', 4)).toEqual({ type: 'web_search_20260209', name: 'web_search', max_uses: 4 })
    expect(webSearchTool('claude-opus-5-5')).toEqual({ type: 'web_search_20260209', name: 'web_search', max_uses: 2 })
  })
})

describe('describeBlock', () => {
  it('formats content blocks into diagnostic summaries', () => {
    expect(describeBlock({ type: 'text', text: 'hello', citations: null })).toBe('text, 5 chars')
    expect(describeBlock({ type: 'thinking', thinking: 'hmm', signature: 'sig' })).toBe('thinking, 3 chars')
    expect(
      describeBlock({ type: 'server_tool_use', id: '1', name: 'web_search', input: { query: 'Montrose' } } as never),
    ).toBe('web_search "Montrose"')
    expect(
      describeBlock({ type: 'web_search_tool_result', tool_use_id: '1', content: { type: 'web_search_tool_result_error', error_code: 'too_many_requests' } } as never),
    ).toBe('search error: too_many_requests')
  })
})
