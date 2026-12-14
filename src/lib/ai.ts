import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { startCall, type CallLog, type CallTask } from './diagnostics.svelte'
import type { Model } from './settings.svelte'

export type FailureKind =
  | 'no-key'
  | 'auth'
  | 'offline'
  | 'timeout'
  | 'rate-limit'
  | 'refusal'
  | 'unparseable'
  | 'error'

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; kind: FailureKind; detail?: string }

/** Anthropic credentials; workspaceId is required only for identity-linked API keys. */
export interface Auth {
  apiKey: string
  workspaceId: string
}

export interface Ask<S extends z.ZodType> {
  task: CallTask
  auth: Auth
  model: Model
  /** Instructions shared by many calls, sent first and marked for prompt caching. */
  system?: string
  content: Anthropic.Messages.MessageParam['content']
  schema: S
  maxTokens: number
  timeoutMs: number
  tools?: Anthropic.Messages.ToolUnion[]
  effort?: 'low' | 'medium' | 'high'
  /** Stops the call, e.g. when its answer is no longer wanted. */
  signal?: AbortSignal
}

export interface SearchOptions {
  maxUses: number
  effort: 'low' | 'medium' | 'high'
  maxTokens: number
  timeoutMs: number
}

// Low effort keeps a lookup fast when the answer needs a search, not deep reasoning.
export const QUICK_SEARCH: SearchOptions = { maxUses: 2, effort: 'low', maxTokens: 4000, timeoutMs: 120_000 }

const MAX_PAUSES = 3
const EXCERPT_LENGTH = 500

function failure<T>(err: unknown): Result<T> {
  if (err instanceof Anthropic.AuthenticationError) return { ok: false, kind: 'auth' }
  if (err instanceof Anthropic.RateLimitError) return { ok: false, kind: 'rate-limit' }
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIUserAbortError) {
    return { ok: false, kind: 'timeout' }
  }
  if (err instanceof Anthropic.APIConnectionError) return { ok: false, kind: 'offline' }
  if (err instanceof Anthropic.APIError) {
    // An error sent mid-stream has no HTTP status, only its type.
    if (err.status === undefined && err.type === 'rate_limit_error') return { ok: false, kind: 'rate-limit' }
    const status = err.status ?? (err.type === 'overloaded_error' ? 529 : undefined)
    return { ok: false, kind: 'error', detail: `${status} ${err.message}` }
  }
  return { ok: false, kind: 'error', detail: err instanceof Error ? err.message : String(err) }
}

function client(auth: Auth, timeoutMs: number, log: CallLog): Anthropic {
  // Retries and connection failures, minus the SDK's own request ids; streamTurn logs successes.
  const note = (message: string) => {
    if (!message.includes(' succeeded with status ')) log.event(message.replace(/^\[[^\]]*\] /, ''))
  }
  return new Anthropic({
    apiKey: auth.apiKey,
    dangerouslyAllowBrowser: true,
    timeout: timeoutMs,
    defaultHeaders: auth.workspaceId ? { 'anthropic-workspace-id': auth.workspaceId } : undefined,
    logLevel: 'info',
    logger: { error: note, warn: note, info: note, debug: () => {} },
  })
}

/** One line per content block, e.g. 'search "Montrose 2016 drinking window"' or "text, 412 chars". */
export function describeBlock(block: Anthropic.Messages.ContentBlock): string {
  switch (block.type) {
    case 'text':
      return `text, ${block.text.length} chars`
    case 'thinking':
      return `thinking, ${block.thinking.length} chars`
    case 'server_tool_use': {
      const query = (block.input as { query?: unknown }).query
      return typeof query === 'string' ? `${block.name} "${query}"` : block.name
    }
    case 'web_search_tool_result':
      return Array.isArray(block.content) ? `${block.content.length} search results` : `search error: ${block.content.error_code}`
    default:
      return block.type
  }
}

// The dynamic-filtering web search variant is for Opus and Sonnet models only.
export function webSearchTool(model: Model, maxUses = 2): Anthropic.Messages.ToolUnion {
  if (model === 'claude-haiku-5-5') {
    return { type: 'web_search_20250305', name: 'web_search', max_uses: maxUses }
  }
  return { type: 'web_search_20260209', name: 'web_search', max_uses: maxUses }
}

export async function streamTurn(
  api: Anthropic,
  params: Anthropic.Messages.MessageCreateParamsNonStreaming,
  signal: AbortSignal,
  log: CallLog,
): Promise<Anthropic.Messages.Message> {
  log.event('request sent')
  const stream = api.messages.stream(params, { signal })
  stream.on('connect', () => {
    log.update({ requestId: stream.request_id ?? undefined })
    log.event('connected')
  })
  stream.on('streamEvent', (event) => {
    if (event.type === 'message_start') log.event('answer started')
  })
  stream.on('contentBlock', (block) => log.event(describeBlock(block)))
  const message = await stream.finalMessage()
  const { usage } = message
  log.update({
    stopReason: message.stop_reason ?? undefined,
    turns: log.record.turns + 1,
    searches: log.record.searches + (usage.server_tool_use?.web_search_requests ?? 0),
    inputTokens: log.record.inputTokens + usage.input_tokens,
    outputTokens: log.record.outputTokens + usage.output_tokens,
  })
  log.event(`stopped: ${message.stop_reason}`)
  return message
}

export async function converse<S extends z.ZodType>(q: Ask<S>, log: CallLog): Promise<Result<z.infer<S>>> {
  const api = client(q.auth, q.timeoutMs, log)
  // The SDK retries a timed-out request twice; one deadline across attempts keeps the wait to timeoutMs.
  const deadline = AbortSignal.timeout(q.timeoutMs)
  const signal = q.signal ? AbortSignal.any([deadline, q.signal]) : deadline
  const format = zodOutputFormat(q.schema)
  // Without `parse`, the stream leaves the answer as text: the first text block may narrate a search.
  const wire = { type: format.type, schema: format.schema }
  const effort = q.effort ? { effort: q.effort } : {}
  const system = q.system ? { system: [{ type: 'text' as const, text: q.system, cache_control: { type: 'ephemeral' as const } }] } : {}
  const messages: Anthropic.Messages.MessageParam[] = [{ role: 'user', content: q.content }]
  let message: Anthropic.Messages.Message
  // Each continuation returns only what it added, so the turn so far is sent back whole.
  let partial: Anthropic.Messages.ContentBlockParam[] = []
  for (let pauses = 0; ; pauses++) {
    const params = { model: q.model, max_tokens: q.maxTokens, ...system, messages, output_config: { ...effort, format: wire } }
    message = await streamTurn(api, q.tools ? { ...params, tools: q.tools } : params, signal, log)
    // A long search can hit the server's tool-loop limit; sending the partial turn back resumes it.
    if (message.stop_reason !== 'pause_turn' || pauses === MAX_PAUSES) break
    partial = [...partial, ...message.content]
    messages.splice(1, Infinity, { role: 'assistant', content: partial })
  }
  if (message.stop_reason === 'refusal') {
    return { ok: false, kind: 'refusal', detail: message.stop_details?.explanation ?? undefined }
  }
  const answer = message.content.findLast((block) => block.type === 'text')?.text
  try {
    if (answer !== undefined) return { ok: true, data: format.parse(answer) }
  } catch {
    // Falls through to unparseable, keeping the start of the answer for the diagnostics.
  }
  log.update({ excerpt: answer?.slice(0, EXCERPT_LENGTH) })
  return { ok: false, kind: 'unparseable' }
}

/**
 * Sends one question to Claude and parses its answer against `schema`. The answer streams in, so
 * the diagnostics show the call from its start and every search or block as it arrives.
 */
export async function ask<S extends z.ZodType>(q: Ask<S>): Promise<Result<z.infer<S>>> {
  const auth: Auth = { apiKey: q.auth.apiKey.trim(), workspaceId: q.auth.workspaceId.trim() }
  if (!auth.apiKey) return { ok: false, kind: 'no-key' }
  if (!navigator.onLine) return { ok: false, kind: 'offline' }
  const log = startCall(q.task, q.model)
  let result: Result<z.infer<S>>
  try {
    result = await converse({ ...q, auth }, log)
  } catch (err) {
    result = failure(err)
    log.event(`failed: ${err instanceof Error ? err.message : String(err)}`)
    if (err instanceof Anthropic.APIError && err.requestID) log.update({ requestId: err.requestID })
  }
  log.finish({ outcome: result.ok ? 'ok' : result.kind, detail: result.ok ? undefined : result.detail })
  return result
}

export function searchAndParse<S extends z.ZodType>(
  task: CallTask,
  auth: Auth,
  model: Model,
  prompt: string,
  schema: S,
  options = QUICK_SEARCH,
): Promise<Result<z.infer<S>>> {
  return ask({
    task,
    auth,
    model,
    content: prompt,
    schema,
    maxTokens: options.maxTokens,
    timeoutMs: options.timeoutMs,
    tools: [webSearchTool(model, options.maxUses)],
    effort: options.effort,
  })
}
