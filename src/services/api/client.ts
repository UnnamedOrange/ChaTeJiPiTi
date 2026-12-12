import { translate, type TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { API_ORIGIN } from './config.js'
import { readMessageEvent } from './parseEvent.js'
import { readServerSentEvents } from './sse.js'
import type {
  AnthropicMessageRequest,
  ApiErrorBody,
  BalanceInfo,
  ChatProtocol,
  FileObject,
  FilePurpose,
  MessageStreamEvent,
  MessageUsage,
  OpenAIChatRequest,
  OpenAIToolCall,
  OpenAIStreamChunk,
  StopReason,
  UserBalance,
} from './types.js'

/** 构建期 API 地址，默认 https://api.deepseek.com；本地开发支持开发服务器代理 */
export { API_ORIGIN } from './config.js'
/** 引用 Files API 上传的文件、调用 Anthropic 兼容 Files API 时必须携带 */
const FILES_BETA = 'files-api-2025-04-14'

export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

/** 去掉末尾斜杠，避免供应商地址与接口路径拼出双斜杠。 */
const withoutTrailingSlash = (value: string): string => value.replace(/\/+$/, '')

/** Anthropic 兼容的 Messages 地址；目录地址可能停在站点根、/v1 或完整路径。 */
export const anthropicMessagesUrl = (baseUrl: string): string => {
  const base = withoutTrailingSlash(baseUrl)
  if (base.endsWith('/messages')) {
    return base
  }
  return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
}

/** OpenAI 兼容的 Chat Completions 地址；目录地址通常停在 /v1。 */
export const openAIChatUrl = (baseUrl: string): string => {
  const base = withoutTrailingSlash(baseUrl)
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
}

/** Files API 地址；供应商地址通常停在 /v1。 */
export const filesUrl = (baseUrl: string): string => `${withoutTrailingSlash(baseUrl)}/files`

const anthropicHeaders = (
  apiKey: string,
  options: { files: boolean; version: boolean }
): Record<string, string> => ({
  ...(apiKey ? { 'x-api-key': apiKey } : {}),
  ...(options.version ? { 'anthropic-version': '2023-06-01' } : {}),
  // Files API 和通过 file_id 引用图片时必传；纯文本聊天无需携带。
  ...(options.files ? { 'anthropic-beta': FILES_BETA } : {}),
})

const openAIHeaders = (apiKey: string): Record<string, string> => ({
  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
})

/** 供应商通过 GET /models 返回的一行。 */
export type AvailableModel = {
  id: string
  name: string
}

/** 用当前地址与 Key 向供应商查询可用模型；不支持列表的供应商会返回错误。 */
export const fetchAvailableModels = async (
  baseUrl: string,
  protocol: ChatProtocol,
  apiKey: string,
  signal?: AbortSignal
): Promise<AvailableModel[]> => {
  const response = await request(`${withoutTrailingSlash(baseUrl)}/models`, {
    method: 'GET',
    headers:
      protocol === 'anthropic-messages'
        ? anthropicHeaders(apiKey, { files: false, version: true })
        : openAIHeaders(apiKey),
    signal,
  })
  const body: unknown = await response.json()
  const rows = Array.isArray(body)
    ? body
    : typeof body === 'object' && body !== null && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : []
  const seen = new Set<string>()
  return rows.flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return []
    }
    const id = (row as { id?: unknown }).id
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) {
      return []
    }
    seen.add(id)
    const displayName = (row as { display_name?: unknown }).display_name
    return [
      {
        id,
        name: typeof displayName === 'string' && displayName.length > 0 ? displayName : id,
      },
    ]
  })
}

/** 用 GET /models 校验内置 DeepSeek 的 API Key（不产生费用） */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
}

/**
 * GET /user/balance 查询账户余额（不产生费用）。
 * 多币种账号返回条目顺序不稳定，优先取有余额的 CNY 条目，避免展示另一币种的零余额。
 */
export const fetchBalance = async (
  apiKey: string,
  signal?: AbortSignal
): Promise<BalanceInfo | null> => {
  const response = await request(`${API_ORIGIN}/user/balance`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal,
  })
  const body = (await response.json()) as UserBalance | null
  const infos = body && Array.isArray(body.balance_infos) ? body.balance_infos : []
  const usable = infos.filter(
    (info) =>
      info !== null &&
      typeof info === 'object' &&
      typeof info.currency === 'string' &&
      Number.isFinite(Number(info.total_balance))
  )
  const positive = usable.filter((info) => Number(info.total_balance) > 0)
  return (
    positive.find((info) => info.currency.toUpperCase() === 'CNY') ??
    positive[0] ??
    usable.find((info) => info.currency.toUpperCase() === 'CNY') ??
    usable[0] ??
    null
  )
}

/**
 * POST {baseUrl}/files 上传附件（不设过期时间，会话里的历史附件一直可用）。
 * purpose 为 null 时不传该字段（图片）；purpose 必须排在 file 之前。
 */
export const uploadFile = async (
  baseUrl: string,
  apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const form = new FormData()
  if (purpose) {
    form.append('purpose', purpose)
  }
  form.append('file', purpose === null ? await resizeUploadImage(file, signal) : file)
  const response = await request(filesUrl(baseUrl), {
    method: 'POST',
    headers: anthropicHeaders(apiKey, { files: true, version: true }),
    body: form,
    signal,
  })
  return (await response.json()) as FileObject
}

/** DELETE {baseUrl}/files/{file_id} */
export const deleteFile = async (
  baseUrl: string,
  apiKey: string,
  fileId: string
): Promise<void> => {
  await request(`${filesUrl(baseUrl)}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: anthropicHeaders(apiKey, { files: true, version: true }),
  })
}

const hasFile = (body: AnthropicMessageRequest) =>
  body.messages.some(
    (message) =>
      typeof message.content !== 'string' &&
      message.content.some(
        (block) =>
          (block.type === 'image' || block.type === 'document') && block.source.type === 'file'
      )
  )

type AnthropicStreamRequest = {
  url: string
  headers: Record<string, string>
  /** 请求体；这里统一补上 stream: true 后序列化 */
  body: unknown
}

/**
 * 读取 Anthropic 兼容的 SSE 流，逐个产出事件，收到 message_stop 时结束。
 * 所有 Anthropic 兼容供应商共用事件格式，只有地址、鉴权和请求体不同。
 * ping、保活注释与无法解析的内容不产出；中止请求时抛出 signal 的 AbortError。
 */
async function* streamAnthropicMessages(
  { url, headers, body }: AnthropicStreamRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const response = await request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...(body as object), stream: true }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    const event = readMessageEvent(payload)
    if (!event) {
      continue
    }
    yield event
    if (event.type === 'message_stop') {
      return
    }
  }
  // 服务端没有提供错误内容时保持为空，不推测断流原因。
  throw new ApiError('interrupted', '')
}

/** POST {baseUrl}/messages（stream: true）；版本头只发给非内置的 Anthropic 兼容服务。 */
export const streamAnthropicMessage = (
  baseUrl: string,
  apiKey: string,
  body: AnthropicMessageRequest,
  signal: AbortSignal,
  options: { version: boolean }
): AsyncGenerator<MessageStreamEvent> =>
  streamAnthropicMessages(
    {
      url: anthropicMessagesUrl(baseUrl),
      headers: {
        ...anthropicHeaders(apiKey, {
          files: hasFile(body),
          version: options.version,
        }),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body,
    },
    signal
  )

/** OpenAI 的 prompt_tokens 含缓存命中，拆成未命中与命中两部分，便于沿用现有计费与展示。 */
const openAIUsage = (usage: NonNullable<OpenAIStreamChunk['usage']>): MessageUsage => {
  const prompt = Math.max(0, usage.prompt_tokens ?? 0)
  const cached = Math.min(prompt, Math.max(0, usage.prompt_tokens_details?.cached_tokens ?? 0))
  return {
    input_tokens: prompt - cached,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cached,
    output_tokens: Math.max(0, usage.completion_tokens ?? 0),
  }
}

const openAIStopReason = (reason: string | null | undefined): StopReason => {
  switch (reason) {
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'content_filter':
      return 'refusal'
    default:
      return 'end_turn'
  }
}

type OpenAIStreamRequest = {
  url: string
  headers: Record<string, string>
  /** 请求体；这里统一补上 stream: true 后序列化 */
  body: unknown
}

/**
 * 读取 OpenAI 兼容的 Chat Completions SSE 流，转换成应用内部的 Anthropic 风格事件。
 * reasoning_content / reasoning 作为思考块，content 作为正文块；[DONE] 或 finish_reason 结束。
 */
async function* streamOpenAIChat(
  { url, headers, body }: OpenAIStreamRequest,
  signal: AbortSignal,
  onToolCalls?: (calls: OpenAIToolCall[]) => void
): AsyncGenerator<MessageStreamEvent> {
  const response = await request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...(body as object), stream: true }),
    signal,
  })
  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }
  let started = false
  let block: { type: 'thinking' | 'text'; index: number } | null = null
  let nextIndex = 0
  let finished = false
  let stopReason: StopReason = 'end_turn'
  let usage: MessageUsage | undefined
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>()

  for await (const { event: eventName, data } of readServerSentEvents(response.body, signal)) {
    if (data === '[DONE]') {
      finished = true
      break
    }
    let payload: unknown
    try {
      payload = JSON.parse(data)
    } catch {
      if (eventName !== 'error') {
        continue
      }
    }
    if (isErrorBody(payload)) {
      throw new ApiError('stream', payload.error.message)
    }
    if (eventName === 'error') {
      throw new ApiError('stream', data)
    }
    if (typeof payload !== 'object' || payload === null) {
      continue
    }
    const chunk = payload as OpenAIStreamChunk
    if (!started) {
      started = true
      yield {
        type: 'message_start',
        message: { id: chunk.id ?? createId(), model: chunk.model ?? '' },
      }
    }
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined
    const delta = choice?.delta
    if (delta) {
      for (const call of delta.tool_calls ?? []) {
        const current = toolCalls.get(call.index) ?? {
          id: '',
          name: '',
          arguments: '',
        }
        if (typeof call.id === 'string' && call.id) {
          current.id = call.id
        }
        if (typeof call.function?.name === 'string' && call.function.name) {
          current.name = call.function.name
        }
        if (typeof call.function?.arguments === 'string') {
          current.arguments += call.function.arguments
        }
        toolCalls.set(call.index, current)
      }
      const thinking = delta.reasoning_content ?? delta.reasoning
      if (typeof thinking === 'string' && thinking) {
        if (block?.type !== 'thinking') {
          if (block) {
            yield { type: 'content_block_stop', index: block.index }
          }
          block = { type: 'thinking', index: nextIndex++ }
          yield {
            type: 'content_block_start',
            index: block.index,
            content_block: { type: 'thinking', thinking: '', signature: '' },
          }
        }
        yield {
          type: 'content_block_delta',
          index: block.index,
          delta: { type: 'thinking_delta', thinking },
        }
      }
      if (typeof delta.content === 'string' && delta.content) {
        if (block?.type !== 'text') {
          if (block) {
            yield { type: 'content_block_stop', index: block.index }
          }
          block = { type: 'text', index: nextIndex++ }
          yield {
            type: 'content_block_start',
            index: block.index,
            content_block: { type: 'text', text: '' },
          }
        }
        yield {
          type: 'content_block_delta',
          index: block.index,
          delta: { type: 'text_delta', text: delta.content },
        }
      }
    }
    if (typeof choice?.finish_reason === 'string') {
      finished = true
      stopReason = openAIStopReason(choice.finish_reason)
    }
    if (chunk.usage) {
      usage = openAIUsage(chunk.usage)
    }
  }
  if (block) {
    yield { type: 'content_block_stop', index: block.index }
  }
  if (!finished) {
    throw new ApiError('interrupted', '')
  }
  if (toolCalls.size > 0) {
    onToolCalls?.(
      [...toolCalls.values()].map((call) => ({
        id: call.id,
        type: 'function' as const,
        function: { name: call.name, arguments: call.arguments },
      }))
    )
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    ...(usage ? { usage } : {}),
  }
  yield { type: 'message_stop' }
}

/** POST {baseUrl}/chat/completions（stream: true） */
export const streamOpenAIMessage = (
  baseUrl: string,
  apiKey: string,
  body: OpenAIChatRequest,
  signal: AbortSignal,
  onToolCalls?: (calls: OpenAIToolCall[]) => void
): AsyncGenerator<MessageStreamEvent> =>
  streamOpenAIChat(
    {
      url: openAIChatUrl(baseUrl),
      headers: {
        ...openAIHeaders(apiKey),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body,
    },
    signal,
    onToolCalls
  )

/** 一次非流式补全，用于标题这类短请求。 */
export type OpenAIChatResult = {
  id: string
  content: string
  toolCalls: OpenAIToolCall[]
  usage?: MessageUsage
}

export const completeOpenAIMessage = async (
  baseUrl: string,
  apiKey: string,
  body: OpenAIChatRequest,
  signal?: AbortSignal
): Promise<OpenAIChatResult> => {
  const response = await request(openAIChatUrl(baseUrl), {
    method: 'POST',
    headers: {
      ...openAIHeaders(apiKey),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...body, stream: false }),
    signal,
  })
  const payload: unknown = await response.json()
  const record =
    typeof payload === 'object' && payload !== null
      ? (payload as {
          id?: unknown
          choices?: {
            message?: {
              content?: unknown
              tool_calls?: unknown
            }
          }[]
          usage?: NonNullable<OpenAIStreamChunk['usage']>
        })
      : {}
  const content = Array.isArray(record.choices) ? record.choices[0]?.message?.content : undefined
  const rawToolCalls = Array.isArray(record.choices)
    ? record.choices[0]?.message?.tool_calls
    : undefined
  const toolCalls = Array.isArray(rawToolCalls)
    ? rawToolCalls.flatMap((value): OpenAIToolCall[] => {
        if (typeof value !== 'object' || value === null) {
          return []
        }
        const item = value as Record<string, unknown>
        const fn = item.function
        if (
          typeof item.id !== 'string' ||
          typeof fn !== 'object' ||
          fn === null ||
          typeof (fn as Record<string, unknown>).name !== 'string' ||
          typeof (fn as Record<string, unknown>).arguments !== 'string'
        ) {
          return []
        }
        return [
          {
            id: item.id,
            type: 'function',
            function: {
              name: (fn as Record<string, string>).name,
              arguments: (fn as Record<string, string>).arguments,
            },
          },
        ]
      })
    : []
  return {
    id: typeof record.id === 'string' && record.id.length > 0 ? record.id : createId(),
    content: typeof content === 'string' ? content : '',
    toolCalls,
    ...(record.usage ? { usage: openAIUsage(record.usage) } : {}),
  }
}
