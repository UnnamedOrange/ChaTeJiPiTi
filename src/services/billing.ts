import type { MessageUsage } from './api/types.js'
import type { ModelCost } from './providers.js'
import type {
  AssistantMessage,
  CostRates,
  MessageCost,
  Session,
  SpeechCost,
  ToolCost,
} from './chat/types.js'

/** 峰时段：UTC 01:00–04:00、06:00–10:00，周末全天按空闲价。 */
const PEAK_WINDOWS: readonly (readonly [number, number])[] = [
  [1, 4],
  [6, 10],
]

const isPeakTime = (at: number): boolean => {
  const date = new Date(at)
  const day = date.getUTCDay()
  if (day === 0 || day === 6) {
    return false
  }
  const hour = date.getUTCHours()
  return PEAK_WINDOWS.some(([start, end]) => hour >= start && hour < end)
}

/** 未配置价格的模型不估算 token 费用，金额记为 0。 */
const ZERO_COST: ModelCost = {
  cacheHit: 0,
  cacheMiss: 0,
  cacheWrite: 0,
  output: 0,
  peak: false,
}

const ratesAt = (cost: ModelCost | null, at: number): { rates: CostRates; peak: boolean } => {
  const price = cost ?? ZERO_COST
  const base: CostRates = {
    cacheHit: price.cacheHit,
    cacheMiss: price.cacheMiss,
    cacheWrite: price.cacheWrite,
    output: price.output,
  }
  if (!price.peak || !isPeakTime(at)) {
    return { rates: base, peak: false }
  }
  return {
    peak: true,
    rates: {
      cacheHit: base.cacheHit * 2,
      cacheMiss: base.cacheMiss * 2,
      cacheWrite: base.cacheWrite * 2,
      output: base.output * 2,
    },
  }
}

const nonNegative = (value: number): number => (Number.isFinite(value) ? Math.max(0, value) : 0)

/** 接口偶尔会给出负数或非数字，计价前统一收敛到非负值。 */
const normalizeUsage = (usage: MessageUsage): MessageUsage => ({
  input_tokens: nonNegative(usage.input_tokens),
  cache_creation_input_tokens: nonNegative(usage.cache_creation_input_tokens),
  cache_read_input_tokens: nonNegative(usage.cache_read_input_tokens),
  output_tokens: nonNegative(usage.output_tokens),
})

/** 耗时缺失或无效时不写入快照，旧记录与未计时的请求不显示吞吐量。 */
const normalizeDuration = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined

const totalTokens = (usage: MessageUsage): number =>
  usage.input_tokens +
  usage.cache_creation_input_tokens +
  usage.cache_read_input_tokens +
  usage.output_tokens

/** 计算一次请求的人民币费用；模型没有价格或没有 token 用量时返回 null。 */
export const calculateMessageCost = (
  cost: ModelCost | null,
  usage: MessageUsage,
  at: number,
  requestId: string,
  durationMs?: number,
  generationMs?: number
): MessageCost | null => {
  const tokens = normalizeUsage(usage)
  if (totalTokens(tokens) === 0) {
    return null
  }
  const { rates, peak } = ratesAt(cost, at)
  const amount =
    (tokens.input_tokens * rates.cacheMiss +
      tokens.cache_creation_input_tokens * rates.cacheWrite +
      tokens.cache_read_input_tokens * rates.cacheHit +
      tokens.output_tokens * rates.output) /
    1_000_000
  const duration = normalizeDuration(durationMs)
  const generation = normalizeDuration(generationMs)
  return {
    requestId,
    at,
    ...(duration === undefined ? {} : { durationMs: duration }),
    ...(generation === undefined ? {} : { generationMs: generation }),
    amount,
    currency: 'CNY',
    peak,
    rates,
    usage: tokens,
  }
}

/** DeepSeek 官方语音合成限时价：1.5 元 / 万计费字符（刊例价 3 元）。 */
const TTS_RATE = 1.5
/** DeepSeek 官方语音识别限时价：0.39 元 / 小时（刊例价 0.78 元）。 */
const ASR_RATE = 0.39

/** 官方计费字符：汉字算 2 个，其他字符算 1 个。 */
export const ttsBillableCharacters = (text: string): number => {
  let count = 0
  for (const character of text) {
    count += /\p{Script=Han}/u.test(character) ? 2 : 1
  }
  return count
}

/** 语音合成按提交文本的计费字符计费。 */
export const calculateTtsCost = (
  text: string,
  at: number,
  requestId: string
): SpeechCost | null => {
  const quantity = ttsBillableCharacters(text)
  return quantity === 0
    ? null
    : {
        requestId,
        at,
        kind: 'tts',
        amount: (quantity * TTS_RATE) / 10_000,
        currency: 'CNY',
        quantity,
        unit: 'character',
      }
}

/** 语音识别按音频时长计费，精确到秒，不足一秒按一秒。 */
export const calculateAsrCost = (durationMs: number, at: number, requestId: string): SpeechCost => {
  const quantity = Math.max(1, Math.ceil(Math.max(0, durationMs) / 1000))
  return {
    requestId,
    at,
    kind: 'asr',
    amount: (quantity * ASR_RATE) / 3600,
    currency: 'CNY',
    quantity,
    unit: 'second',
  }
}

/** 请求结束后把本次费用追加到回复；同一请求 ID 只记一次。durationMs 为本次请求耗时。 */
export const withReplyCost = (
  reply: AssistantMessage,
  cost: ModelCost | null,
  requestId: string | undefined,
  at: number,
  durationMs?: number,
  generationMs?: number,
  { usage = reply.usage, title = false }: { usage?: MessageUsage; title?: boolean } = {}
): AssistantMessage => {
  if (!requestId || !usage || at <= 0) {
    return reply
  }
  if (reply.costs?.some((item) => item.requestId === requestId)) {
    return reply
  }
  const messageCost = calculateMessageCost(cost, usage, at, requestId, durationMs, generationMs)
  return messageCost
    ? {
        ...reply,
        costs: [...(reply.costs ?? []), title ? { ...messageCost, title: true } : messageCost],
      }
    : reply
}

/** 单次请求的输出吞吐量（token / 秒）；缺少耗时的旧记录返回 null。 */
export const getCostThroughput = (cost: MessageCost): number | null => {
  // 读取缓存优先使用首 token 后的解码时长；旧记录没有该字段时回退到总时长。
  const duration = normalizeDuration(cost.generationMs) ?? normalizeDuration(cost.durationMs)
  return duration === undefined ? null : cost.usage.output_tokens / (duration / 1000)
}

export type MessageBilling = {
  amount: number
  calls: number
  tokens: {
    input: number
    cacheRead: number
    cacheCreation: number
    output: number
  }
  /** 本轮输出吞吐量（token / 秒）；只统计正式回答，标题请求不论快慢都不并入。 */
  throughput: number | null
  /** 全部模型请求，含标题请求。 */
  entries: MessageCost[]
  /** 正式回答请求；续写或工具轮次会产生多次。 */
  requests: MessageCost[]
  /** 与首条用户消息并行发出的标题请求。 */
  titles: MessageCost[]
  tools: ToolCost[]
  speech: SpeechCost[]
  /** 正式回答的模型 token 费用；标题、工具与语音各自单独列出。 */
  tokenAmount: number
}

/** 汇总一条回复的费用；续写产生的多次请求按时间排列。 */
export const getMessageBilling = (message: AssistantMessage): MessageBilling => {
  const entries = [...(message.costs ?? [])].sort((a, b) => a.at - b.at)
  const titles = entries.filter((cost) => cost.title === true)
  const requests = entries.filter((cost) => cost.title !== true)
  const tools = [...(message.toolCosts ?? [])].sort((a, b) => a.at - b.at)
  const speech = [...(message.speechCosts ?? [])].sort((a, b) => a.at - b.at)
  const tokens = { input: 0, cacheRead: 0, cacheCreation: 0, output: 0 }
  let amount = 0
  let tokenAmount = 0
  for (const cost of entries) {
    amount += cost.amount
    // 标题请求单独列为标题计费，不并入回答的 token 汇总。
    if (cost.title === true) {
      continue
    }
    tokenAmount += cost.amount
    tokens.input += cost.usage.input_tokens
    tokens.cacheRead += cost.usage.cache_read_input_tokens
    tokens.cacheCreation += cost.usage.cache_creation_input_tokens
    tokens.output += cost.usage.output_tokens
  }
  for (const cost of tools) {
    amount += cost.amount
  }
  for (const cost of speech) {
    amount += cost.amount
  }
  // 自动标题请求不属于回答本身，只单独展示，不参与本轮回答的吞吐量。
  const measured = requests
  const measuredOutput = measured.reduce((sum, cost) => sum + cost.usage.output_tokens, 0)
  const duration = measured.reduce(
    (sum, cost) =>
      sum + (normalizeDuration(cost.generationMs) ?? normalizeDuration(cost.durationMs) ?? 0),
    0
  )
  const timed = measured.every(
    (cost) =>
      normalizeDuration(cost.generationMs) !== undefined ||
      normalizeDuration(cost.durationMs) !== undefined
  )
  return {
    amount,
    calls: entries.length,
    tokens,
    throughput: measured.length > 0 && timed ? measuredOutput / (duration / 1000) : null,
    entries,
    requests,
    titles,
    tools,
    speech,
    tokenAmount,
  }
}

/** 汇总一个会话全部分支的费用；用于侧边栏累计花费。 */
export const getSessionCost = (session: Session): number => {
  let amount = 0
  for (const message of session.messages) {
    if (message.role !== 'assistant') {
      continue
    }
    for (const cost of message.costs ?? []) {
      amount += cost.amount
    }
    for (const cost of message.toolCosts ?? []) {
      amount += cost.amount
    }
    for (const cost of message.speechCosts ?? []) {
      amount += cost.amount
    }
  }
  return amount
}

/** 会话与单次请求金额：固定四位小数，过小金额给出下限提示。 */
export const formatCost = (value: number): string =>
  value > 0 && value < 0.0001 ? '<¥0.0001' : `¥${value.toFixed(4)}`

/** 余额金额按接口币种显示，保留两位小数。 */
export const formatBalance = (value: number, currency: string): string => {
  const code = currency.toUpperCase()
  const symbol = code === 'CNY' ? '¥' : code === 'USD' ? '$' : code === 'EUR' ? '€' : `${code} `
  return `${symbol}${value.toFixed(2)}`
}

/** Token 数量使用 K / M 缩写，去掉无意义的 .0。 */
export const formatTokens = (value: number): string => {
  if (value < 1000) {
    return String(Math.round(value))
  }
  if (value < 999_950) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}K`
  }
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** 吞吐量统一保留一位小数，单位 token / 秒。 */
export const formatThroughput = (value: number): string => `${value.toFixed(1)} tokens/s`

/** 费用栏中的时间统一用两位时分，语言跟随应用设置。 */
export const formatCostTime = (at: number, locale: string): string =>
  new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
