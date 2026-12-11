import { API_ORIGIN } from './api/config.js'
import type { ChatProtocol } from './api/types.js'

/** 内置 DeepSeek 供应商的固定标识；默认模型也由它提供。 */
export const BUILTIN_PROVIDER_ID = 'deepseek'
export const DEFAULT_MODEL_ID = 'deepseek-flash'

/** 一次模型选择：供应商与模型都按标识引用，展示名称永远来自目录。 */
export type ModelSelection = {
  providerId: string
  modelId: string
}

/** 供应商来源：内置、开源目录或用户手动添加。 */
export type ProviderSource = 'builtin' | 'catalog' | 'manual'

/** 目录和自定义模型都可声明的思考强度；off 与 default 由应用统一处理。 */
export const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

/** default 表示不显式传强度，off 表示关闭思考。 */
export type ThinkingEffort = 'default' | 'off' | ThinkingLevel

/** 模型声明支持的思考强度；值为实际发给接口的参数，缺省或 null 表示不支持。 */
export type ThinkingLevelMap = Partial<Record<ThinkingLevel | 'off', string | null>>

export const isThinkingLevel = (value: unknown): value is ThinkingLevel =>
  typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value)

export const isThinkingEffort = (value: unknown): value is ThinkingEffort =>
  value === 'default' || value === 'off' || isThinkingLevel(value)

/** 一个模型具备的扩展能力；请求构造与界面开关只读取这里。 */
export type ModelCapabilities = {
  /** 接受内联图片输入。 */
  images: boolean
  /** 支持 Files API 上传文件，图片与文档都走服务端文件引用。 */
  files: boolean
  /** 支持深度思考或推理参数。 */
  thinking: boolean
  /** 支持 DeepSeek 风格的联网搜索服务端工具。 */
  search: boolean
  /** 支持阅读链接服务端工具。 */
  readLinks: boolean
  /** 支持服务端自动生成标题。 */
  title: boolean
  /** 支持 latest_reminder 扩展角色。 */
  latestReminder: boolean
  /** 支持安全审核参数。 */
  safetyCheck: boolean
}

/** 单价快照，人民币元 / 百万 token。 */
export type ModelCost = {
  cacheHit: number
  cacheMiss: number
  cacheWrite: number
  output: number
  /** 是否按 DeepSeek 峰谷价计费。 */
  peak: boolean
}

export type ProviderModel = {
  id: string
  name: string
  protocol: ChatProtocol
  /** 目录模型自带的接口地址；缺省时使用供应商地址。 */
  baseUrl?: string
  capabilities: ModelCapabilities
  /** 模型支持的思考强度；缺省时只提供默认与关闭。 */
  thinkingLevelMap?: ThinkingLevelMap
  /** pi-ai 目录声明该模型支持在同一对话中切换思考强度。 */
  midConvoEffort?: boolean
  contextWindow?: number
  maxTokens?: number
  cost?: ModelCost
  source: ProviderSource
}

export type Provider = {
  id: string
  name: string
  baseUrl: string
  protocol: ChatProtocol
  apiKey: string | null
  requiresKey: boolean
  source: ProviderSource
  models: ProviderModel[]
}

/** 开源供应商目录中的一行；模型在选中后再按需拉取。 */
export type CatalogProvider = {
  id: string
  name: string
}

export const DEFAULT_SELECTION: ModelSelection = {
  providerId: BUILTIN_PROVIDER_ID,
  modelId: DEFAULT_MODEL_ID,
}

const FULL_CAPABILITIES: ModelCapabilities = {
  images: true,
  files: true,
  thinking: true,
  search: true,
  readLinks: true,
  title: true,
  latestReminder: true,
  safetyCheck: true,
}

const CATALOG_CAPABILITIES: ModelCapabilities = {
  images: false,
  files: false,
  thinking: false,
  search: false,
  readLinks: false,
  title: false,
  latestReminder: false,
  safetyCheck: false,
}

/** 手动供应商的初始能力：文本之外的能力都由用户按服务端实际情况勾选。 */
export const MANUAL_CAPABILITIES: ModelCapabilities = { ...CATALOG_CAPABILITIES }

/** pi-ai 目录的公开数据源；@latest 让供应商与模型随上游发布更新。 */
export const CATALOG_DATA_ORIGIN =
  'https://cdn.jsdelivr.net/npm/@earendil-works/pi-ai@latest/dist/providers/data'

/** 目录价格以美元 / 百万 token 列出，这里折算成应用统一的人民币展示口径。 */
const CATALOG_USD_TO_CNY = 7.2

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  fireworks: 'Fireworks',
  google: 'Google',
  'google-vertex': 'Google Vertex',
  groq: 'Groq',
  huggingface: 'Hugging Face',
  meta: 'Meta',
  minimax: 'MiniMax',
  'minimax-cn': 'MiniMax 中国',
  mistral: 'Mistral',
  moonshotai: 'Moonshot AI',
  'moonshotai-cn': 'Moonshot AI 中国',
  nvidia: 'NVIDIA',
  openai: 'OpenAI',
  'openai-codex': 'OpenAI Codex',
  opencode: 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
  openrouter: 'OpenRouter',
  together: 'Together AI',
  'vercel-ai-gateway': 'Vercel AI Gateway',
  xai: 'xAI',
  xiaomi: 'Xiaomi MiMo',
  zai: 'Z.ai',
  'zai-coding-cn': 'Z.ai 中国',
  cerebras: 'Cerebras',
  baseten: 'Baseten',
  azure: 'Azure OpenAI',
  'amazon-bedrock': 'Amazon Bedrock',
  'github-copilot': 'GitHub Copilot',
  'ant-ling': 'Ant Ling',
  radius: 'Radius',
  typesafe: 'TypeSafe',
}

/** 供应商标识的展示名称；未知标识按连字符分词后首字母大写。 */
export const providerDisplayName = (id: string): string =>
  PROVIDER_NAMES[id] ??
  id
    .split('-')
    .filter(Boolean)
    .map((part) => (part === 'ai' ? 'AI' : part[0]?.toUpperCase() + part.slice(1)))
    .join(' ')

/** 新供应商或模型标识：小写字母开头，只含小写字母、数字与连字符。 */
export const isProviderId = (value: string): boolean =>
  /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value)

/** 内置 DeepSeek 供应商；Key 从旧版本迁移而来，模型固定为官方目录。 */
export const createBuiltinProvider = (apiKey: string | null): Provider => ({
  id: BUILTIN_PROVIDER_ID,
  name: 'DeepSeek',
  baseUrl: `${API_ORIGIN}/anthropic/v1`,
  protocol: 'anthropic-messages',
  apiKey,
  requiresKey: true,
  source: 'builtin',
  models: [
    {
      id: DEFAULT_MODEL_ID,
      name: 'DeepSeek V4.1 Flash',
      protocol: 'anthropic-messages',
      capabilities: { ...FULL_CAPABILITIES },
      thinkingLevelMap: { low: 'low', high: 'high', max: 'max' },
      contextWindow: 1_000_000,
      maxTokens: 384_000,
      cost: { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 0.02, output: 4, peak: true },
      source: 'builtin',
    },
    {
      id: 'deepseek-v4-pro',
      name: 'DeepSeek V4.1 Pro',
      protocol: 'anthropic-messages',
      capabilities: { ...FULL_CAPABILITIES },
      thinkingLevelMap: { high: 'high', max: 'max' },
      contextWindow: 1_000_000,
      maxTokens: 128_000,
      cost: { cacheHit: 0.15, cacheMiss: 4.5, cacheWrite: 0.15, output: 13.5, peak: true },
      source: 'builtin',
    },
  ],
})

/** 让内置供应商始终存在，并保留用户已经填写的 Key 与地址。 */
export const withBuiltinProvider = (providers: Provider[], apiKey: string | null): Provider[] => {
  const builtin = providers.find((provider) => provider.id === BUILTIN_PROVIDER_ID)
  if (builtin) {
    const fallback = createBuiltinProvider(apiKey)
    return providers.map((provider) =>
      provider.id === BUILTIN_PROVIDER_ID
        ? {
            ...provider,
            apiKey: provider.apiKey ?? fallback.apiKey,
            models:
              provider.models.length > 0
                ? provider.models.map((model) => {
                    const official = fallback.models.find((item) => item.id === model.id)
                    return official
                      ? { ...model, thinkingLevelMap: official.thinkingLevelMap }
                      : model
                  })
                : fallback.models,
          }
        : provider
    )
  }
  return [createBuiltinProvider(apiKey), ...providers]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const costOf = (value: unknown): ModelCost | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const input = numberOf(value.input)
  const output = numberOf(value.output)
  if (input === undefined && output === undefined) {
    return undefined
  }
  const toCny = (rate: number | undefined) => (rate ?? 0) * CATALOG_USD_TO_CNY
  return {
    cacheHit: toCny(numberOf(value.cacheRead)),
    cacheMiss: toCny(input),
    cacheWrite: toCny(numberOf(value.cacheWrite)),
    output: toCny(output),
    peak: false,
  }
}

const thinkingLevelMapOf = (value: unknown): ThinkingLevelMap | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const map: ThinkingLevelMap = {}
  let found = false
  for (const level of [...THINKING_LEVELS, 'off'] as const) {
    const raw = value[level]
    if (typeof raw === 'string' && raw.length > 0) {
      map[level] = raw
      found = true
    }
  }
  return found ? map : undefined
}

/**
 * 把 pi-ai 目录收敛成 OpenAI 兼容模型列表。
 * 两份清单的模型都能通过 OpenAI 兼容接口访问：OpenAI 清单优先，Anthropic 独有条目沿用同一代号。
 */
export const catalogModels = (raw: unknown): ProviderModel[] => {
  if (!isRecord(raw)) {
    return []
  }
  const openai = raw['openai-completions']
  if (!isRecord(openai)) {
    return []
  }
  const models = new Map<string, ProviderModel>()
  const collect = (bucket: unknown, withBaseUrl: boolean) => {
    if (!isRecord(bucket)) {
      return
    }
    for (const [key, value] of Object.entries(bucket)) {
      if (!key.startsWith('chat:') || !isRecord(value) || value.type !== 'chat') {
        continue
      }
      const id = stringOf(value.id)
      if (!id || models.has(id)) {
        continue
      }
      const input = Array.isArray(value.input)
        ? value.input.filter((item): item is string => typeof item === 'string')
        : []
      const thinkingLevelMap = thinkingLevelMapOf(value.thinkingLevelMap)
      const compat = isRecord(value.compat) ? value.compat : undefined
      models.set(id, {
        id,
        name: stringOf(value.name) ?? id,
        protocol: 'openai-completions',
        ...(withBaseUrl && stringOf(value.baseUrl) !== undefined
          ? { baseUrl: stringOf(value.baseUrl) }
          : {}),
        capabilities: {
          ...CATALOG_CAPABILITIES,
          images: input.includes('image'),
          thinking: value.reasoning === true,
        },
        ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
        ...(compat?.supportsMidConvoEffort === true ? { midConvoEffort: true } : {}),
        ...(numberOf(value.contextWindow) === undefined
          ? {}
          : { contextWindow: numberOf(value.contextWindow) }),
        ...(numberOf(value.maxTokens) === undefined
          ? {}
          : { maxTokens: numberOf(value.maxTokens) }),
        ...(costOf(value.cost) === undefined ? {} : { cost: costOf(value.cost) }),
        source: 'catalog',
      })
    }
  }
  collect(openai, true)
  collect(raw['anthropic-messages'], false)
  return [...models.values()]
}

/** 用目录模型构造一个可添加的开源供应商；除内置 DeepSeek 外一律使用 OpenAI 兼容接口。 */
export const providerFromCatalog = (id: string, models: ProviderModel[]): Provider => ({
  id,
  name: providerDisplayName(id),
  baseUrl: models.find((model) => model.baseUrl !== undefined)?.baseUrl ?? '',
  protocol: 'openai-completions',
  apiKey: null,
  requiresKey: true,
  source: 'catalog',
  models,
})

/** 一个模型实际支持的思考档位，按由弱到强排列。 */
export const thinkingLevelsOf = (model: ProviderModel): ThinkingLevel[] =>
  THINKING_LEVELS.filter((level) => thinkingEffortValue(model, level) !== undefined)

/** 把应用档位翻译成接口参数；default/off 不传参，缺失映射也不传。 */
export const thinkingEffortValue = (
  model: ProviderModel,
  effort: ThinkingEffort
): string | undefined => {
  if (effort === 'default') {
    return undefined
  }
  const key = effort === 'off' ? 'off' : effort
  const value = model.thinkingLevelMap?.[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** 模型切换或旧记录缺少档位时，把不可用的档位收回到默认。 */
export const normalizeThinkingEffort = (
  model: ProviderModel,
  effort: ThinkingEffort
): ThinkingEffort => {
  if (!model.capabilities.thinking || effort === 'off') {
    return 'off'
  }
  if (effort === 'default') {
    return 'default'
  }
  return thinkingEffortValue(model, effort) === undefined ? 'default' : effort
}

/** 按标识查找供应商与模型；选择失效时返回 null，由调用方给出明确处理。 */
export const findModel = (
  providers: readonly Provider[],
  selection: ModelSelection | null
): { provider: Provider; model: ProviderModel } | null => {
  if (!selection) {
    return null
  }
  const provider = providers.find((item) => item.id === selection.providerId)
  const model = provider?.models.find((item) => item.id === selection.modelId)
  return provider && model ? { provider, model } : null
}

/** 当前选择是否已有可用凭据；不需要 Key 的本地服务直接视为可用。 */
export const providerReady = (provider: Provider): boolean =>
  !provider.requiresKey || Boolean(provider.apiKey)

/** 官方模型只有在配置 Key 后才进入模型列表；其他供应商始终保持可见。 */
export const providerSelectable = (provider: Provider): boolean =>
  provider.id !== BUILTIN_PROVIDER_ID || Boolean(provider.apiKey)

/** 模型能否接受附件；文档只在 Files API 能力下可发送。 */
export const acceptsAttachments = (model: ProviderModel): boolean =>
  model.capabilities.images || model.capabilities.files

/** 某个具体附件能否进入该模型的请求。 */
export const acceptsAttachment = (model: ProviderModel, isImage: boolean): boolean =>
  model.capabilities.files || (model.capabilities.images && isImage)
