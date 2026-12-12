import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'
import {
  DEFAULT_SELECTION,
  THINKING_LEVELS,
  findModel,
  isThinkingEffort,
  isThinkingFormat,
  providerSelectable,
  withBuiltinProvider,
  type ModelSelection,
  type Provider,
  type ProviderModel,
  type ThinkingEffort,
  type ThinkingLevelMap,
} from './providers.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 本机设置，存 localStorage：供应商、模型选择、会话模型记录、语言、主题、位置、朗读音色、思考强度与搜索开关、侧边栏收起状态 */
type Settings = {
  providers: Provider[]
  selection: ModelSelection
  /** 每个会话最后一次实际发起请求的模型；新对话用 NEW_CHAT_MODEL_KEY。 */
  sessionModels: Record<string, ModelSelection>
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  thinkingEffort: ThinkingEffort
  search: boolean
  siderCollapsed: boolean
}

/** 欢迎页（尚未创建会话）使用的记录键。 */
export const NEW_CHAT_MODEL_KEY = '__new__'

const KEYS = {
  providers: 'chat-demo:providers',
  selection: 'chat-demo:model-selection',
  sessionModels: 'chat-demo:session-models',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  thinkingEffort: 'chat-demo:thinking-effort',
  search: 'chat-demo:search',
  newChatSettings: 'chat-demo:new-chat-settings',
  siderCollapsed: 'chat-demo:sider-collapsed',
  /* 旧版本设置，仅用于迁移。 */
  legacyApiKey: 'chat-demo:api-key',
  legacyMode: 'chat-demo:mode',
  legacySearch: 'chat-demo:search',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isProtocol = (value: unknown): value is Provider['protocol'] =>
  value === 'anthropic-messages' || value === 'openai-completions'

const parseThinkingLevelMap = (value: unknown): ThinkingLevelMap | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const map: ThinkingLevelMap = {}
  let found = false
  for (const level of [...THINKING_LEVELS, 'off'] as const) {
    const raw = value[level]
    if (raw === null) {
      map[level] = null
      found = true
    } else if (typeof raw === 'string' && raw.length > 0) {
      map[level] = raw
      found = true
    }
  }
  return found ? map : undefined
}

const parseModel = (value: unknown, source: Provider['source']): ProviderModel | null => {
  if (!isRecord(value) || typeof value.id !== 'string' || !isRecord(value.capabilities)) {
    return null
  }
  const capabilities = value.capabilities
  const thinkingLevelMap = parseThinkingLevelMap(value.thinkingLevelMap)
  return {
    id: value.id,
    name: typeof value.name === 'string' && value.name.length > 0 ? value.name : value.id,
    protocol: isProtocol(value.protocol) ? value.protocol : 'openai-completions',
    ...(typeof value.baseUrl === 'string' && value.baseUrl.length > 0
      ? { baseUrl: value.baseUrl }
      : {}),
    capabilities: {
      images: capabilities.images === true,
      files: capabilities.files === true,
      thinking: capabilities.thinking === true,
      search: capabilities.search === true,
      readLinks: capabilities.readLinks === true,
      title: capabilities.title === true,
      latestReminder: capabilities.latestReminder === true,
      safetyCheck: capabilities.safetyCheck === true,
    },
    ...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
    ...(isThinkingFormat(value.thinkingFormat) ? { thinkingFormat: value.thinkingFormat } : {}),
    ...(value.supportsReasoningEffort === false ? { supportsReasoningEffort: false } : {}),
    ...(value.midConvoEffort === true ? { midConvoEffort: true } : {}),
    ...(typeof value.contextWindow === 'number' ? { contextWindow: value.contextWindow } : {}),
    ...(typeof value.maxTokens === 'number' ? { maxTokens: value.maxTokens } : {}),
    ...(isRecord(value.cost) &&
    typeof value.cost.cacheHit === 'number' &&
    typeof value.cost.cacheMiss === 'number' &&
    typeof value.cost.output === 'number'
      ? {
          cost: {
            cacheHit: value.cost.cacheHit,
            cacheMiss: value.cost.cacheMiss,
            cacheWrite:
              typeof value.cost.cacheWrite === 'number'
                ? value.cost.cacheWrite
                : value.cost.cacheHit,
            output: value.cost.output,
            peak: value.cost.peak === true,
          },
        }
      : {}),
    source,
  }
}

const parseProviders = (raw: string | null): Provider[] | null => {
  if (!raw) {
    return null
  }
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) {
      return null
    }
    const providers = value.flatMap((item): Provider[] => {
      if (
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        typeof item.baseUrl !== 'string' ||
        !isProtocol(item.protocol) ||
        !Array.isArray(item.models)
      ) {
        return []
      }
      const source =
        item.source === 'builtin' || item.source === 'manual' || item.source === 'catalog'
          ? item.source
          : 'manual'
      // 非内置供应商统一走 OpenAI 兼容接口，旧数据在这里迁移。
      const protocol =
        source === 'builtin' ? item.protocol : ('openai-completions' as const)
      const migrated = protocol !== item.protocol
      const trimmedBaseUrl = item.baseUrl.replace(/\/+$/, '')
      const baseUrl =
        source !== 'builtin' && !trimmedBaseUrl.endsWith('/v1')
          ? `${trimmedBaseUrl}/v1`
          : item.baseUrl
      const models = item.models
        .map((model) => parseModel(model, source))
        .filter((model): model is ProviderModel => model !== null)
        .map((model) =>
          migrated ? { ...model, protocol, baseUrl: undefined } : model
        )
      if (models.length === 0) {
        return []
      }
      return [
        {
          id: item.id,
          // 没有显示名称时，供应商名称就是它的代号。
          name: item.name.length > 0 ? item.name : item.id,
          baseUrl,
          protocol,
          apiKey: typeof item.apiKey === 'string' && item.apiKey.length > 0 ? item.apiKey : null,
          requiresKey: item.requiresKey !== false,
          source,
          models,
        },
      ]
    })
    return providers.length > 0 ? providers : null
  } catch {
    return null
  }
}

const legacyApiKey = (): string | null => {
  const key = read(KEYS.legacyApiKey)
  return key && key.length > 0 ? key : null
}

const initialProviders = (): Provider[] => {
  const parsed = parseProviders(read(KEYS.providers))
  const legacySearch = read(KEYS.legacySearch) === 'true' || read(KEYS.legacyMode) === 'search'
  write(KEYS.legacyMode, null)
  if (legacySearch) {
    write(KEYS.search, 'true')
  }
  const providers = withBuiltinProvider(parsed ?? [], legacyApiKey())
  write(KEYS.providers, JSON.stringify(providers))
  return providers
}

const defaultSelectionFor = (providers: Provider[]): ModelSelection => {
  const preferred = findModel(providers, DEFAULT_SELECTION)
  if (preferred && providerSelectable(preferred.provider)) {
    return DEFAULT_SELECTION
  }
  const first = providers.find(
    (provider) => providerSelectable(provider) && provider.models.length > 0
  )
  const model = first?.models[0]
  return first && model ? { providerId: first.id, modelId: model.id } : DEFAULT_SELECTION
}

const initialSelection = (providers: Provider[]): ModelSelection => {
  const saved = read(KEYS.selection)
  if (saved) {
    try {
      const value: unknown = JSON.parse(saved)
      if (
        isRecord(value) &&
        typeof value.providerId === 'string' &&
        typeof value.modelId === 'string'
      ) {
        const selection = { providerId: value.providerId, modelId: value.modelId }
        const found = findModel(providers, selection)
        if (found && providerSelectable(found.provider)) {
          return selection
        }
      }
    } catch {
      // 无效的选择回退到默认模型
    }
  }
  const fallback = defaultSelectionFor(providers)
  write(KEYS.selection, JSON.stringify(fallback))
  return fallback
}

const sessionModels = (fallback: ModelSelection): Record<string, ModelSelection> => {
  const parsed = read(KEYS.sessionModels)
  const models: Record<string, ModelSelection> = {}
  if (parsed) {
    try {
      const value: unknown = JSON.parse(parsed)
      if (isRecord(value)) {
        for (const [key, entry] of Object.entries(value)) {
          if (
            isRecord(entry) &&
            typeof entry.providerId === 'string' &&
            typeof entry.modelId === 'string'
          ) {
            models[key] = { providerId: entry.providerId, modelId: entry.modelId }
          }
        }
      }
    } catch {
      // 无效记录按缺失处理
    }
  }
  if (!models[NEW_CHAT_MODEL_KEY]) {
    models[NEW_CHAT_MODEL_KEY] = fallback
    write(KEYS.sessionModels, JSON.stringify(models))
  }
  return models
}

const initialThinkingEffort = (): ThinkingEffort => {
  const saved = read(KEYS.thinkingEffort)
  if (isThinkingEffort(saved)) {
    return saved
  }
  return read(KEYS.thinking) === 'true' ? 'default' : 'off'
}

const providers = initialProviders()
const initial = initialSelection(providers)
const effort = initialThinkingEffort()

export const useSettings = create<Settings>(() => ({
  providers,
  selection: initial,
  sessionModels: sessionModels(initial),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: effort !== 'off',
  thinkingEffort: effort,
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
}))

const persistProviders = (next: Provider[], selection: ModelSelection) => {
  write(KEYS.providers, JSON.stringify(next))
  write(KEYS.selection, JSON.stringify(selection))
  useSettings.setState({ providers: next, selection })
}

const fallbackSelection = (next: Provider[], current: ModelSelection): ModelSelection => {
  const selected = findModel(next, current)
  return selected && providerSelectable(selected.provider) ? current : defaultSelectionFor(next)
}

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setThinking = (thinking: boolean) => {
  const thinkingEffort: ThinkingEffort = thinking ? 'default' : 'off'
  write(KEYS.thinking, String(thinking))
  write(KEYS.thinkingEffort, thinkingEffort)
  useSettings.setState({ thinking, thinkingEffort })
}

/** 选择思考强度；off 同步关闭思考开关。 */
export const setThinkingEffort = (thinkingEffort: ThinkingEffort) => {
  write(KEYS.thinkingEffort, thinkingEffort)
  write(KEYS.thinking, String(thinkingEffort !== 'off'))
  useSettings.setState({ thinking: thinkingEffort !== 'off', thinkingEffort })
}

/** 欢迎页自己的思考强度与联网状态快照，避免被上一个会话覆盖。 */
export type NewChatSettings = {
  thinkingEffort: ThinkingEffort
  search: boolean
}

export const readNewChatSettings = (): NewChatSettings | null => {
  const raw = read(KEYS.newChatSettings)
  if (!raw) {
    return null
  }
  try {
    const value: unknown = JSON.parse(raw)
    if (
      isRecord(value) &&
      isThinkingEffort(value.thinkingEffort) &&
      typeof value.search === 'boolean'
    ) {
      return { thinkingEffort: value.thinkingEffort, search: value.search }
    }
  } catch {
    // 无效快照按未保存处理
  }
  return null
}

export const saveNewChatSettings = (settings: NewChatSettings) => {
  write(KEYS.newChatSettings, JSON.stringify(settings))
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

/** 选择模型；目录中不存在的选择直接忽略，避免写入无法请求的组合。 */
export const selectModel = (selection: ModelSelection) => {
  const { providers } = useSettings.getState()
  const selected = findModel(providers, selection)
  if (!selected || !providerSelectable(selected.provider)) {
    return
  }
  write(KEYS.selection, JSON.stringify(selection))
  useSettings.setState({ selection })
}

/** 记录一个会话最后一次实际发起请求的模型；只由发送与重试调用。 */
export const rememberSessionModel = (key: string, selection: ModelSelection) => {
  const state = useSettings.getState()
  const current = state.sessionModels[key]
  if (current?.providerId === selection.providerId && current.modelId === selection.modelId) {
    return
  }
  const next = { ...state.sessionModels, [key]: selection }
  write(KEYS.sessionModels, JSON.stringify(next))
  useSettings.setState({ sessionModels: next })
}

export const forgetSessionModel = (key: string) => {
  const state = useSettings.getState()
  if (!Object.hasOwn(state.sessionModels, key)) {
    return
  }
  const next = Object.fromEntries(
    Object.entries(state.sessionModels).filter(([id]) => id !== key)
  )
  write(KEYS.sessionModels, JSON.stringify(next))
  useSettings.setState({ sessionModels: next })
}

/** 删除全部或导入替换会话时清掉旧会话记录，保留欢迎页选择。 */
export const resetSessionModels = () => {
  const state = useSettings.getState()
  const next: Record<string, ModelSelection> = {}
  const welcome = state.sessionModels[NEW_CHAT_MODEL_KEY]
  if (welcome) {
    next[NEW_CHAT_MODEL_KEY] = welcome
  }
  write(KEYS.sessionModels, JSON.stringify(next))
  useSettings.setState({ sessionModels: next })
}

export const setProviderApiKey = (providerId: string, apiKey: string | null) => {
  const state = useSettings.getState()
  const next = state.providers.map((provider) =>
    provider.id === providerId
      ? { ...provider, apiKey: apiKey && apiKey.length > 0 ? apiKey : null }
      : provider
  )
  persistProviders(next, fallbackSelection(next, state.selection))
}

export const addProvider = (provider: Provider) => {
  const state = useSettings.getState()
  if (state.providers.some((item) => item.id === provider.id)) {
    return
  }
  const next = [...state.providers, provider]
  persistProviders(next, fallbackSelection(next, state.selection))
}

export const updateProvider = (providerId: string, update: (provider: Provider) => Provider) => {
  const state = useSettings.getState()
  const next = state.providers.map((provider) =>
    provider.id === providerId ? update(provider) : provider
  )
  persistProviders(next, fallbackSelection(next, state.selection))
}

export const setProviderModels = (providerId: string, models: ProviderModel[]) => {
  const state = useSettings.getState()
  const provider = state.providers.find((item) => item.id === providerId)
  if (!provider || JSON.stringify(provider.models) === JSON.stringify(models)) {
    return
  }
  const next = state.providers.map((item) => (item.id === providerId ? { ...item, models } : item))
  persistProviders(next, fallbackSelection(next, state.selection))
}

export const removeProvider = (providerId: string) => {
  const state = useSettings.getState()
  if (providerId === 'deepseek') {
    return
  }
  const next = state.providers.filter((provider) => provider.id !== providerId)
  persistProviders(next, fallbackSelection(next, state.selection))
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}

/** 内置 DeepSeek 的 API Key。 */
export const getDeepSeekProvider = (): Provider | undefined =>
  useSettings.getState().providers.find((provider) => provider.id === 'deepseek')

export const getDeepSeekApiKey = (): string | null => getDeepSeekProvider()?.apiKey ?? null
