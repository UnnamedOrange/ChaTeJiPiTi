import { create } from 'zustand'
import { getAbortReason, throwIfAborted } from '../../utils/abort.js'
import { formatSessionTitle } from '../../utils/format.js'
import { createId } from '../../utils/id.js'
import { toImagePayload, type ImagePayload } from '../../utils/imagePayload.js'
import {
  ApiError,
  completeOpenAIMessage,
  streamAnthropicMessage,
  streamOpenAIMessage,
} from '../api/client.js'
import type {
  AnthropicMessageRequest,
  MessageStreamEvent,
  MessageUsage,
  OpenAIToolCall,
} from '../api/types.js'
import { extractFileIds, getFileErrorCode, isRetryableApiError } from '../api/errors.js'
import {
  cancelUpload,
  checkImageFileIds,
  describeUploadError,
  uploadAttachment,
  useUploads,
  type UploadProvider,
} from '../attachments.js'
import { refreshBalance } from '../balance.js'
import { withReplyCost } from '../billing.js'
import {
  BUILTIN_PROVIDER_ID,
  acceptsAttachment,
  findModel,
  normalizeThinkingEffort,
  openAIThinkingParams,
  providerReady,
  providerSelectable,
  thinkingEffortValue,
  type ModelSelection,
  type Provider,
  type ProviderModel,
  type ThinkingEffort,
} from '../providers.js'
import {
  NEW_CHAT_MODEL_KEY,
  forgetSessionModel,
  getDeepSeekApiKey,
  readNewChatSettings,
  rememberSessionModel,
  resetSessionModels,
  saveNewChatSettings,
  selectModel as selectGlobalModel,
  setSearch,
  setThinkingEffort,
  useSettings,
} from '../settings.js'
import { refreshUsage, removeSessionUsage, updateSessionUsage } from '../usage.js'
import { DEFAULT_SYSTEM_PROMPT, getSelectedSystemPromptContent } from '../systemPrompts.js'
import { appendBranch, getVisibleMessages, normalizeSession, selectVersion } from './branches.js'
import { withSearchCitations } from './citations.js'
import * as db from './db.js'
import {
  clearAllDrafts,
  clearDraft,
  clearSentDraft,
  getDraft,
  prepareDraftMessage,
} from './drafts.js'
import { createLatestReminder } from './latestReminder.js'
import { executeToolCalls } from './tools/loop.js'
import type { ToolExecutor } from './tools/types.js'
import { webFetchTool } from './tools/webFetch.js'
import { webSearchTool } from './tools/webSearch.js'
import { getSessionSettings } from './sessionSettings.js'
import { takePendingSpeechCosts } from './speechCosts.js'
import {
  applyEvent,
  canContinueReply,
  getContextRounds,
  settleReply,
  toContinuationPrefix,
  toOpenAIMessages,
  toRequestMessages,
  type ExternalImages,
} from './reply.js'
import {
  toSessionSummary,
  type AssistantMessage,
  type FileAttachment,
  type Message,
  type Session,
  type SessionSummary,
  type SpeechCost,
  type UserMessage,
} from './types.js'

/** 普通 Anthropic 兼容服务的输出上限；目录模型未声明时使用。 */
const DEFAULT_MAX_TOKENS = 8192
/** 思考预算必须小于输出上限。 */
const THINKING_BUDGET = 2048
/** 保留最近打开的详情；当前会话、生成中及尚未成功保存的会话不淘汰。 */
const SESSION_CACHE_LIMIT = 5
/** 安全审核固定开启，支持该能力的模型都走扩展模式 */
const SAFETY_CHECK = { level: 'high' } as const
/** 服务端判定 file_id 失效后，重新补传并重发的最多次数（不含首次请求） */
const FILE_RETRY_LIMIT = 2
/** 退避基数，第 n 次重试等待 2^n 倍；连续失败达到上限就放弃，把原始报错展示出来 */
const FILE_RETRY_BASE_DELAY = 1000

/** 网页服务端工具按模型能力与搜索开关注入；其他服务端扩展不经过这里。 */
const serverTools = (
  model: ProviderModel,
  search: boolean,
  webTools: boolean
): NonNullable<AnthropicMessageRequest['tools']> => {
  const tools: NonNullable<AnthropicMessageRequest['tools']> = []
  if (webTools && model.capabilities.readLinks) {
    tools.push({ type: 'deepseek_read_url', name: 'deepseek_read_url' })
  }
  if (webTools && search && model.capabilities.search) {
    tools.push({ type: 'deepseek_web_search', name: 'deepseek_web_search' })
  }
  return tools
}

const uploadProviderOf = (provider: Provider): UploadProvider => ({
  id: provider.id,
  baseUrl: provider.baseUrl,
  apiKey: provider.apiKey ?? '',
})

/** 当前选择对应的供应商与模型；目录缺失时返回 null。 */
const currentModel = (): { provider: Provider; model: ProviderModel } | null => {
  const { providers, selection } = useSettings.getState()
  return findModel(providers, selection)
}

/** 原生服务端搜索只属于 DeepSeek；其他模型复用内置 DeepSeek 的 Search API。 */
export const modelCanSearch = (model: ProviderModel): boolean =>
  Boolean(getDeepSeekApiKey()) &&
  ((model.protocol === 'anthropic-messages' && model.capabilities.search) ||
    model.protocol === 'openai-completions')

/** 一条回复对应的供应商与模型；旧记录没有供应商时按内置 DeepSeek 或当前选择解析。 */
const replyModel = (
  reply: AssistantMessage
): { provider: Provider; model: ProviderModel } | null => {
  const { providers, selection } = useSettings.getState()
  const chosen: ModelSelection | null =
    reply.providerId && reply.model
      ? { providerId: reply.providerId, modelId: reply.model }
      : reply.model
        ? { providerId: BUILTIN_PROVIDER_ID, modelId: reply.model }
        : selection
  return findModel(providers, chosen) ?? findModel(providers, selection)
}

/** 允许自动补标题的请求；手动重命名后取消本轮标题写入，包含主动清空标题的情况。 */
const titleRequests = new Set<AbortController>()
/** 每个会话最多补一次通用标题，避免失败后每次回复都重复计费。 */
const titleAttempts = new Set<string>()
const TITLE_PROMPT =
  '使用四到五个字直接返回这句话的简要主题，不要解释、不要标点、不要语气词、不要多余文本，不要加粗，如果没有主题，请直接返回“闲聊”'
const TITLE_MAX_TOKENS = 128
/** 标题只按首条用户消息生成，取开头一段就够；这是标题请求的全部输入。 */
const TITLE_INPUT_CHARS = 1000

const isPlaceholderTitle = (session: Session): boolean => {
  const timestamp = formatSessionTitle(session.createdAt)
  return !session.title || (timestamp !== null && session.title === timestamp)
}

const sanitizeTitle = (value: string): string =>
  value
    .split('\n')[0]
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”‘’《》]+|[\s"'“”‘’《》]+$/g, '')
    .trim()
    .slice(0, 40)

/** 标题请求的用量快照；主回答仍在流式时先暂存，等本轮收尾再并入回复。 */
type TitleCost = {
  replyId: string
  requestId: string
  at: number
  durationMs: number
  usage: MessageUsage
}

const pendingTitleCosts = new Map<string, TitleCost[]>()
/** 会话级标题请求；手动重命名时中止，避免覆盖用户输入的名称。 */
const titleControllers = new Map<string, AbortController>()

/** 把标题请求的费用并入本轮回复；流式刷新会整体覆盖回复，因此只在流结束后调用。 */
const attachTitleCost = (sessionId: string, model: ProviderModel, cost: TitleCost) => {
  const currentReply = getSession(sessionId)?.messages.find(
    (message) => message.id === cost.replyId && message.role === 'assistant'
  )
  if (currentReply?.role !== 'assistant') {
    return
  }
  updateReply(
    sessionId,
    // 标题请求只计费，不参与回答的吞吐量；用量必须取标题请求自己的结果。
    withReplyCost(
      currentReply,
      model.cost ?? null,
      cost.requestId,
      cost.at,
      cost.durationMs,
      undefined,
      { usage: cost.usage, title: true }
    )
  )
  persist(sessionId)
  const updated = getSession(sessionId)
  if (updated) {
    updateSessionUsage(updated)
  }
}

/**
 * 通用模型没有服务端标题字段，改用首条用户消息并行发起一次非流式短请求。
 * 输入只有用户输入本身，不等待也不参考回答；请求先于正式对话请求发出，标题结果先落库。
 */
const generateSessionTitle = async (
  sessionId: string,
  replyId: string,
  question: UserMessage,
  provider: Provider,
  model: ProviderModel
) => {
  const text = question.content.trim()
  const session = getSession(sessionId)
  if (!text || !session || !isPlaceholderTitle(session) || titleAttempts.has(sessionId)) {
    return
  }
  titleAttempts.add(sessionId)
  const controller = new AbortController()
  titleControllers.set(sessionId, controller)
  const timeout = setTimeout(() => controller.abort(), 30_000)
  const startedAt = Date.now()
  // 标题只需要一句话，按模型格式显式关闭思考，避免推理 token 计入输出并挤占标题额度。
  const titleThinking = openAIThinkingParams(provider, model, 'off')
  try {
    const result = await completeOpenAIMessage(
      model.baseUrl ?? provider.baseUrl,
      provider.apiKey ?? '',
      {
        model: model.id,
        messages: [
          { role: 'system', content: TITLE_PROMPT },
          { role: 'user', content: text.slice(0, TITLE_INPUT_CHARS) },
        ],
        max_tokens: TITLE_MAX_TOKENS,
        ...titleThinking,
      },
      controller.signal
    )
    const title = sanitizeTitle(result.content)
    const current = getSession(sessionId)
    if (!controller.signal.aborted && title && current && isPlaceholderTitle(current)) {
      updateSession(sessionId, (value) => ({ ...value, title }))
      persist(sessionId)
    }
    if (result.usage) {
      const cost: TitleCost = {
        replyId,
        requestId: result.id,
        at: startedAt,
        durationMs: Date.now() - startedAt,
        usage: result.usage,
      }
      // 主回答还在流式刷新时先暂存，等本轮收尾统一并入，避免被整体覆盖。
      if (get().streaming[sessionId]) {
        pendingTitleCosts.set(sessionId, [...(pendingTitleCosts.get(sessionId) ?? []), cost])
      } else {
        attachTitleCost(sessionId, model, cost)
      }
    }
  } catch {
    // 标题只是增强信息，失败不影响主回答
  } finally {
    clearTimeout(timeout)
    if (titleControllers.get(sessionId) === controller) {
      titleControllers.delete(sessionId)
    }
  }
}

type ChatState = {
  ready: boolean
  initError: boolean
  /** 历史导入或全部删除期间锁定交互，提交成功前仍展示原有记录。 */
  importingHistory: boolean
  /** 仅列表元数据，按 updatedAt 降序；流式消息更新不会改变此数组。 */
  sessions: SessionSummary[]
  sessionCache: Record<string, Session>
  sessionLoadErrors: Record<string, boolean>
  sessionSaveErrors: Record<string, boolean>
  /** null 表示新对话（欢迎页） */
  activeId: string | null
  /** 正在生成回复的会话 */
  streaming: Record<string, AbortController>
}

export const useChatStore = create<ChatState>(() => ({
  ready: false,
  initError: false,
  importingHistory: false,
  sessions: [],
  sessionCache: {},
  sessionLoadErrors: {},
  sessionSaveErrors: {},
  activeId: null,
  streaming: {},
}))

const { getState: get, setState: set } = useChatStore

const sortSessions = (sessions: SessionSummary[]) =>
  [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

const getSession = (id: string) => {
  const cache = get().sessionCache
  return Object.hasOwn(cache, id) ? cache[id] : undefined
}

const getStreamController = (id: string) => {
  const streams = get().streaming
  return Object.hasOwn(streams, id) ? streams[id] : undefined
}

const sameSummary = (a: SessionSummary, b: SessionSummary) =>
  a.title === b.title && a.createdAt === b.createdAt && a.updatedAt === b.updatedAt

const sessionAccess = new Map<string, number>()
const unsavedSessions = new Set<string>()
/** 保存失败时保留原件，重试成功后才释放。 */
const pendingFiles = new Map<string, db.StoredFile[]>()
const deletingSessions = new Set<string>()
const deletionTasks = new Set<Promise<boolean>>()
const streamFlushes = new Map<string, () => void>()
let accessSequence = 0
let historyEpoch = 0
let initTask: Promise<void> | undefined
const sessionLoads = new Map<string, { promise: Promise<void> }>()

const touchSession = (id: string) => sessionAccess.set(id, ++accessSequence)

const trimSessionCache = () => {
  const state = get()
  const ids = Object.keys(state.sessionCache)
  if (ids.length <= SESSION_CACHE_LIMIT) {
    return
  }
  const removable = ids
    .filter(
      (id) =>
        id !== state.activeId &&
        !Object.hasOwn(state.streaming, id) &&
        !unsavedSessions.has(id) &&
        !deletingSessions.has(id)
    )
    .sort((a, b) => (sessionAccess.get(a) ?? 0) - (sessionAccess.get(b) ?? 0))
  const evicted = new Set(removable.slice(0, ids.length - SESSION_CACHE_LIMIT))
  for (const id of evicted) {
    sessionAccess.delete(id)
  }
  if (evicted.size > 0) {
    set({
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([id]) => !evicted.has(id))
      ),
    })
  }
}

const updateSession = (id: string, update: (session: Session) => Session) =>
  set((state) => {
    const previous = Object.hasOwn(state.sessionCache, id) ? state.sessionCache[id] : undefined
    if (!previous) {
      return state
    }
    const session = update(previous)
    if (session === previous) {
      return state
    }
    return {
      sessionCache: { ...state.sessionCache, [id]: session },
      sessions: sameSummary(previous, session)
        ? state.sessions
        : sortSessions(
            state.sessions.map((summary) =>
              summary.id === id ? toSessionSummary(session) : summary
            )
          ),
    }
  })

const updateReply = (sessionId: string, reply: AssistantMessage) =>
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.id === reply.id && message.role === 'assistant'
        ? {
            ...reply,
            // 信任是本地元数据，不受流式正文更新覆盖。
            trustedHtml: message.trustedHtml,
            parentId: message.parentId,
            selectedChildId: message.selectedChildId,
          }
        : message
    ),
  }))

/** 语音输出费用直接记到被朗读的回答上；同一请求只记一次。 */
export const recordMessageSpeechCost = (sessionId: string, messageId: string, cost: SpeechCost) => {
  const session = getSession(sessionId)
  const message = session?.messages.find((item) => item.id === messageId)
  if (
    !message ||
    message.role !== 'assistant' ||
    message.speechCosts?.some((item) => item.requestId === cost.requestId)
  ) {
    return
  }
  updateSession(sessionId, (current) => ({
    ...current,
    messages: current.messages.map((item) =>
      item.id === messageId && item.role === 'assistant'
        ? { ...item, speechCosts: [...(item.speechCosts ?? []), cost] }
        : item
    ),
  }))
  const saving = persist(sessionId)
  void saving.then(() => {
    const updated = getSession(sessionId)
    if (updated) {
      updateSessionUsage(updated)
    }
  })
}

/** 记录某条回答里受信任的 HTML 内容哈希；只存在本机会话，不进历史导入导出。 */
export const setHtmlPreviewTrust = (
  sessionId: string,
  messageId: string,
  hash: string,
  trusted: boolean
) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  let changed = false
  updateSession(sessionId, (session) => {
    const target = session.messages.find((message) => message.id === messageId)
    if (target?.role !== 'assistant') {
      return session
    }
    const hashes = new Set(target.trustedHtml ?? [])
    if (hashes.has(hash) === trusted) {
      return session
    }
    if (trusted) {
      hashes.add(hash)
    } else {
      hashes.delete(hash)
    }
    changed = true
    return {
      ...session,
      messages: session.messages.map((message) =>
        message.id === messageId && message.role === 'assistant'
          ? { ...message, trustedHtml: hashes.size > 0 ? [...hashes] : undefined }
          : message
      ),
    }
  })
  if (changed) {
    persist(sessionId)
  }
}

const persist = (sessionId: string): Promise<void> => {
  const session = getSession(sessionId)
  if (!session) {
    return Promise.resolve()
  }
  unsavedSessions.add(sessionId)
  if (deletingSessions.has(sessionId)) {
    return Promise.resolve()
  }
  const epoch = historyEpoch
  const files = pendingFiles.get(sessionId)
  return db
    .saveSession(session, files)
    .then(() => {
      if (epoch !== historyEpoch || !getSession(sessionId)) {
        return
      }
      if (pendingFiles.get(sessionId) === files) {
        pendingFiles.delete(sessionId)
      }
      if (getSession(sessionId) === session) {
        unsavedSessions.delete(sessionId)
        set((state) => ({
          sessionSaveErrors: Object.fromEntries(
            Object.entries(state.sessionSaveErrors).filter(([id]) => id !== sessionId)
          ),
        }))
        trimSessionCache()
      }
    })
    .catch((error: unknown) => {
      db.reportStorageError('save session')(error)
      if (epoch === historyEpoch && getSession(sessionId)) {
        set((state) => ({
          sessionSaveErrors: { ...state.sessionSaveErrors, [sessionId]: true },
        }))
      }
    })
}

export const retrySaveSessions = () => {
  if (!get().importingHistory) {
    const saves = [...unsavedSessions].map(async (id) => {
      const session = getSession(id)
      await persist(id)
      const summary = get().sessions.find((item) => item.id === id)
      if (session && summary && summary.updatedAt === session.updatedAt) {
        updateSessionUsage(session)
      }
    })
    void Promise.all(saves)
  }
}

/** 离开前先合并尚未绘制的增量；隐藏期间浏览器可能暂停动画帧。 */
export const bindChatPersistence = () => {
  const save = () => {
    if (get().importingHistory) {
      return
    }
    for (const [id, flush] of streamFlushes) {
      flush()
      persist(id)
    }
    for (const id of unsavedSessions) {
      if (!streamFlushes.has(id)) {
        persist(id)
      }
    }
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      save()
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', save)
  }
}

/** 切回会话时恢复它最后一次实际使用的模型；只选择、不发送时不改记录。 */
const restoreSessionSettings = (session: Session) => {
  const settings = getSessionSettings(session)
  const current = useSettings.getState()
  if (settings) {
    const thinkingEffort = settings.thinkingEffort ?? (settings.thinking ? 'default' : 'off')
    if (current.thinkingEffort !== thinkingEffort) {
      setThinkingEffort(thinkingEffort)
    }
    if (current.search !== settings.search) {
      setSearch(settings.search)
    }
  }
  const recorded = current.sessionModels[session.id] ?? settings?.selection
  const found = recorded ? findModel(current.providers, recorded) : null
  if (!recorded || !found || !providerSelectable(found.provider)) {
    return
  }
  // 旧会话没有独立记录时，用最后一条回答的推断值补一次。
  if (!current.sessionModels[session.id]) {
    rememberSessionModel(session.id, recorded)
  }
  if (
    current.selection.providerId !== recorded.providerId ||
    current.selection.modelId !== recorded.modelId
  ) {
    selectGlobalModel(recorded)
  }
}

/** 欢迎页使用自己的记录，避免从老会话切回来时被老会话的选择覆盖。 */
const restoreNewChatModel = () => {
  const { providers, sessionModels } = useSettings.getState()
  const recorded = sessionModels[NEW_CHAT_MODEL_KEY]
  const found = recorded ? findModel(providers, recorded) : null
  if (recorded && found && providerSelectable(found.provider)) {
    selectGlobalModel(recorded)
  }
}

/** 欢迎页也恢复自己的思考强度与联网状态，避免继承上一个会话。 */
const restoreNewChatSettings = () => {
  const saved = readNewChatSettings()
  if (!saved) {
    return
  }
  const current = useSettings.getState()
  if (current.thinkingEffort !== saved.thinkingEffort) {
    setThinkingEffort(saved.thinkingEffort)
  }
  if (current.search !== saved.search) {
    setSearch(saved.search)
  }
}

/** 深度思考档位与联网搜索随会话保存；模型记录只由实际请求更新。 */
const saveSessionSettings = (sessionId: string | null) => {
  if (sessionId === null || get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  const { thinkingEffort, search } = useSettings.getState()
  const thinking = thinkingEffort !== 'off'
  if (
    !session ||
    (session.settings?.thinking === thinking &&
      session.settings.thinkingEffort === thinkingEffort &&
      session.settings.search === search)
  ) {
    return
  }
  updateSession(sessionId, (current) => ({
    ...current,
    settings: { ...current.settings, thinking, thinkingEffort, search },
  }))
  persist(sessionId)
}

/** 选择思考档位并随会话保存，切回会话时恢复。 */
export const selectSessionThinking = (sessionId: string | null, effort: ThinkingEffort) => {
  setThinkingEffort(effort)
  if (sessionId === null) {
    saveNewChatSettings({ thinkingEffort: effort, search: useSettings.getState().search })
  } else {
    saveSessionSettings(sessionId)
  }
}

/** 联网搜索随会话保存，切回会话时恢复；模型不支持时请求构造会忽略。 */
export const selectSessionSearch = (sessionId: string | null, search: boolean) => {
  if (useSettings.getState().search !== search) {
    setSearch(search)
  }
  if (sessionId === null) {
    saveNewChatSettings({ thinkingEffort: useSettings.getState().thinkingEffort, search })
  } else {
    saveSessionSettings(sessionId)
  }
}

/** 切换联网搜索并随会话保存。 */
export const toggleSessionSearch = (sessionId: string | null) => {
  selectSessionSearch(sessionId, !useSettings.getState().search)
}

/** 选择模型只改当前界面；欢迎页会单独记录，老会话等到真正请求时才更新。 */
export const selectSessionModel = (sessionId: string | null, selection: ModelSelection) => {
  selectGlobalModel(selection)
  if (sessionId === null) {
    rememberSessionModel(NEW_CHAT_MODEL_KEY, selection)
  }
}

type ReplyOptions = {
  /** 本次请求使用的模型；缺省沿用当前选择。 */
  selection?: ModelSelection
  /** 本次请求的思考强度；缺省沿用当前开关。 */
  thinkingEffort?: ThinkingEffort
}

/** 按当前选择创建回复，可覆盖本次请求的模型与思考强度；目录缺失时返回 null，由调用方拒绝发送。 */
const createReply = (options: ReplyOptions = {}): AssistantMessage | null => {
  const settings = useSettings.getState()
  const selected = options.selection
    ? findModel(settings.providers, options.selection)
    : currentModel()
  if (!selected) {
    return null
  }
  const effort = normalizeThinkingEffort(
    selected.model,
    options.thinkingEffort ?? settings.thinkingEffort
  )
  return {
    id: createId(),
    role: 'assistant',
    createdAt: Date.now(),
    providerId: selected.provider.id,
    model: selected.model.id,
    thinking: effort !== 'off',
    thinkingEffort: effort,
    search: settings.search && modelCanSearch(selected.model),
    prefix: true,
    status: 'pending',
    blocks: [],
  }
}

/** 仍在生成中的回复（页面关闭或导出时未结束）按「已停止」处理 */
const settleInterrupted = (session: Session): Session => {
  if (
    !session.messages.some(
      (m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
    )
  ) {
    return session
  }
  return {
    ...session,
    messages: session.messages.map((m) =>
      m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming')
        ? settleReply(m, 'stopped', session.updatedAt)
        : m
    ),
  }
}

export const initChat = (): Promise<void> => {
  if (get().ready) {
    return Promise.resolve()
  }
  if (initTask) {
    return initTask
  }
  const epoch = historyEpoch
  set({ initError: false })
  initTask = (async () => {
    try {
      const summaries = await db.loadSessionSummaries()
      if (epoch === historyEpoch) {
        set({ ready: true, sessions: sortSessions(summaries) })
        if (get().activeId === null) {
          restoreNewChatModel()
          restoreNewChatSettings()
        }
      }
    } catch (error) {
      if (epoch === historyEpoch) {
        set({ initError: true })
        db.reportStorageError('read local sessions')(error)
      }
    } finally {
      if (epoch === historyEpoch) {
        initTask = undefined
      }
    }
  })()
  return initTask
}

/** 同一会话合并并发读取；切换只改变 activeId，旧请求不会把界面切回去。 */
const ensureSessionLoaded = (id: string): Promise<void> => {
  if (getSession(id)) {
    return Promise.resolve()
  }
  const pending = sessionLoads.get(id)
  if (pending) {
    return pending.promise
  }
  const epoch = historyEpoch
  set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: false } }))
  const load = { promise: Promise.resolve() }
  sessionLoads.set(id, load)
  load.promise = (async () => {
    try {
      const stored = await db.loadSession(id)
      if (epoch !== historyEpoch || sessionLoads.get(id) !== load) {
        return
      }
      const summary = get().sessions.find((session) => session.id === id)
      if (!summary) {
        return
      }
      if (!stored) {
        throw new Error(`Session ${id} is missing from local storage`)
      }
      const settled = settleInterrupted(normalizeSession(stored))
      // 读取期间可能已在列表重命名，保留最新元数据，不能让旧读取覆盖它。
      const session = sameSummary(settled, summary) ? settled : { ...settled, ...summary }
      touchSession(id)
      set((state) => ({ sessionCache: { ...state.sessionCache, [id]: session } }))
      if (get().activeId === id) {
        restoreSessionSettings(session)
      }
      if (session !== stored) {
        persist(id)
      }
      trimSessionCache()
    } catch (error) {
      if (epoch === historyEpoch && sessionLoads.get(id) === load) {
        set((state) => ({ sessionLoadErrors: { ...state.sessionLoadErrors, [id]: true } }))
        db.reportStorageError('read session')(error)
      }
    } finally {
      if (sessionLoads.get(id) === load) {
        sessionLoads.delete(id)
      }
    }
  })()
  return load.promise
}

/** 等所有回复的收尾（落盘）完成 */
const waitForIdle = (sessionId?: string) =>
  new Promise<void>((resolve) => {
    const isIdle = (state: ChatState) =>
      sessionId === undefined
        ? Object.keys(state.streaming).length === 0
        : !Object.hasOwn(state.streaming, sessionId)
    if (isIdle(get())) {
      resolve()
      return
    }
    const unsubscribe = useChatStore.subscribe((state) => {
      if (isIdle(state)) {
        unsubscribe()
        resolve()
      }
    })
  })

/**
 * 替换历史对话：先写入暂存，成功后原子替换旧记录；写入为空即删除全部会话与附件。
 * 期间停止生成并禁止修改会话；失败时清除暂存，保留原有记录。
 */
export const replaceHistory = async (write: () => Promise<void>): Promise<number> => {
  if (get().importingHistory) {
    throw new Error('History replacement is already in progress')
  }
  set({ importingHistory: true })
  try {
    for (const controller of Object.values(get().streaming)) {
      controller.abort()
    }
    // 已开始的单条删除先同步到内存，避免本次替换失败后列表残留已被删除的记录。
    await Promise.all(deletionTasks)
    historyEpoch += 1
    initTask = undefined
    sessionLoads.clear()
    await waitForIdle()
    await db.clearStaging()
    let summaries: SessionSummary[]
    try {
      await write()
      summaries = await db.commitStaging()
    } catch (error) {
      await db.clearStaging().catch(db.reportStorageError('clear unfinished history replacement'))
      throw error
    }
    sessionAccess.clear()
    unsavedSessions.clear()
    pendingFiles.clear()
    clearAllDrafts()
    resetSessionModels()
    titleAttempts.clear()
    titleControllers.forEach((controller) => controller.abort())
    titleControllers.clear()
    set({
      ready: true,
      initError: false,
      sessions: sortSessions(summaries),
      sessionCache: {},
      sessionLoadErrors: {},
      sessionSaveErrors: {},
      activeId: null,
    })
    restoreNewChatModel()
    void refreshUsage()
    return summaries.length
  } finally {
    set({ importingHistory: false })
    retrySaveSessions()
    const { activeId, ready } = get()
    // 替换失败时恢复被取消的详情读取，原有记录继续可用。
    if (activeId !== null) {
      void ensureSessionLoaded(activeId)
    } else if (!ready) {
      void initChat()
    }
  }
}

export const newChat = () => {
  if (!get().importingHistory) {
    set({ activeId: null })
    restoreNewChatModel()
    restoreNewChatSettings()
    trimSessionCache()
  }
}

export const selectSession = (id: string) => {
  if (!get().importingHistory && get().sessions.some((session) => session.id === id)) {
    touchSession(id)
    set({ activeId: id })
    const session = getSession(id)
    if (session) {
      restoreSessionSettings(session)
    }
    void ensureSessionLoaded(id)
    trimSessionCache()
  }
}

export const renameSession = (id: string, title: string) => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return
  }
  const controller = getStreamController(id)
  if (controller) {
    titleRequests.delete(controller)
  }
  const titleController = titleControllers.get(id)
  if (titleController) {
    titleController.abort()
    titleControllers.delete(id)
  }
  if (getSession(id)) {
    updateSession(id, (session) => ({ ...session, title }))
    persist(id)
  } else {
    set((state) => ({
      sessions: state.sessions.map((session) =>
        session.id === id ? { ...session, title } : session
      ),
    }))
    void db.renameSession(id, title).catch(db.reportStorageError('rename session'))
  }
}

/**
 * 删除会话；本地原件仅在没有其他会话引用时清理。远端文件不删：导入、编辑、重新生成都会复用同一个附件，
 * 同一服务端文件可能被多个会话引用，不维护引用计数。
 */
export const removeSession = (id: string): Promise<boolean> => {
  const task = removeSessionData(id).finally(() => deletionTasks.delete(task))
  deletionTasks.add(task)
  return task
}

const removeSessionData = async (id: string): Promise<boolean> => {
  if (get().importingHistory || deletingSessions.has(id)) {
    return false
  }
  const epoch = historyEpoch
  deletingSessions.add(id)
  try {
    getStreamController(id)?.abort()
    titleControllers.get(id)?.abort()
    titleControllers.delete(id)
    // 等本会话的流收尾，避免删除之后又被收尾保存写回来。
    await waitForIdle(id)
    if (epoch !== historyEpoch) {
      return false
    }
    await db.deleteSession(id)
    if (epoch !== historyEpoch) {
      return true
    }
    sessionLoads.delete(id)
    sessionAccess.delete(id)
    unsavedSessions.delete(id)
    pendingFiles.delete(id)
    clearDraft(id)
    set((state) => ({
      sessions: state.sessions.filter((session) => session.id !== id),
      sessionCache: Object.fromEntries(
        Object.entries(state.sessionCache).filter(([key]) => key !== id)
      ),
      sessionLoadErrors: Object.fromEntries(
        Object.entries(state.sessionLoadErrors).filter(([key]) => key !== id)
      ),
      sessionSaveErrors: Object.fromEntries(
        Object.entries(state.sessionSaveErrors).filter(([key]) => key !== id)
      ),
      activeId: state.activeId === id ? null : state.activeId,
    }))
    removeSessionUsage(id)
    forgetSessionModel(id)
    titleAttempts.delete(id)
    if (get().activeId === null) {
      restoreNewChatModel()
      restoreNewChatSettings()
    }
    return true
  } catch (error) {
    db.reportStorageError('delete session')(error)
    return false
  } finally {
    deletingSessions.delete(id)
    // 删除失败时保留会话，并保存停止生成后的最新状态。
    if (getSession(id)) {
      if (get().importingHistory) {
        unsavedSessions.add(id)
      } else {
        persist(id)
      }
    }
  }
}

export const stopReply = (sessionId: string) => getStreamController(sessionId)?.abort()

/**
 * 提交指定会话的最新草稿；null 表示新建会话。
 * 同步接收成功才清空草稿，附件原件由会话接管；保存失败仍通过保存入口重试。
 */
export const sendMessage = (targetSessionId: string | null) => {
  if (get().importingHistory || !get().ready) {
    return false
  }
  const selected = currentModel()
  if (!selected) {
    return false
  }
  const draft = getDraft(targetSessionId)
  // 当前模型不接受的附件不能悄悄丢掉；界面会提示先移除或换回支持的模型。
  if (draft.attachments.some((file) => !acceptsAttachment(selected.model, file.isImage))) {
    return false
  }
  const prepared = prepareDraftMessage(
    draft,
    useUploads.getState().tasks,
    selected.model.capabilities.files,
    selected.provider.id
  )
  if (!prepared) {
    return false
  }
  const { text, files } = prepared
  const now = Date.now()
  if (targetSessionId === null) {
    const { thinkingEffort, search } = useSettings.getState()
    saveNewChatSettings({ thinkingEffort, search })
  }
  /** 不支持自动标题的模型用当前系统时间命名新会话；支持时留给服务端生成智能标题。 */
  const timeTitled = !selected.model.capabilities.title
  let sessionId = targetSessionId
  if (
    sessionId !== null &&
    (deletingSessions.has(sessionId) || getStreamController(sessionId) || !getSession(sessionId))
  ) {
    return false
  }
  if (sessionId === null) {
    const { thinkingEffort, search } = useSettings.getState()
    const effort = normalizeThinkingEffort(selected.model, thinkingEffort)
    const session: Session = {
      id: createId(),
      title: timeTitled ? (formatSessionTitle(now) ?? '') : '',
      createdAt: now,
      updatedAt: now,
      messages: [],
      rootMessageId: null,
      settings: {
        thinking: effort !== 'off',
        thinkingEffort: effort,
        search,
        systemPrompt: getSelectedSystemPromptContent(),
      },
    }
    sessionId = session.id
    touchSession(session.id)
    set((state) => ({
      sessions: [toSessionSummary(session), ...state.sessions],
      sessionCache: { ...state.sessionCache, [session.id]: session },
      activeId: session.id,
    }))
  }
  const current = getSession(sessionId)
  if (!current) {
    return false
  }
  saveSessionSettings(sessionId)
  // 不支持标题扩展的模型补上当前时间。
  if (timeTitled && !current.title) {
    const title = formatSessionTitle(now)
    if (title) {
      updateSession(sessionId, (session) => (session.title ? session : { ...session, title }))
    }
  }
  const history = getVisibleMessages(current)
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files: files.map(({ id, serverId, serverProviderId, name, size, isImage, mimeType }) => ({
      id,
      serverId,
      ...(serverProviderId ? { serverProviderId } : {}),
      // Files API 的上传副本已在草稿阶段检查过长边；其他模型不经过 Files API。
      imageSizeChecked: isImage && serverId !== null,
      name,
      size,
      isImage,
      mimeType,
    })),
    createdAt: now,
  }
  const reply = createReply()
  if (!reply) {
    return false
  }
  const speechCosts = takePendingSpeechCosts(targetSessionId)
  const nextReply = speechCosts.length > 0 ? { ...reply, speechCosts } : reply
  updateSession(sessionId, (session) => ({
    ...appendBranch(session, history.at(-1)?.id ?? null, [question, nextReply]),
    updatedAt: now,
  }))
  if (files.length > 0) {
    pendingFiles.set(sessionId, [
      ...(pendingFiles.get(sessionId) ?? []),
      ...files.map(({ id, blob }) => ({ id, blob })),
    ])
  }
  persist(sessionId)
  clearSentDraft(targetSessionId)
  void streamReply(sessionId, nextReply, { history, question })
  return true
}

/**
 * 重新生成当前路径上的回答：在原问题下新增版本，不覆盖旧回答和后续对话。
 * 传入 options 时按其中的模型与思考强度发出本次请求，不改动会话当前选择。
 */
export const regenerateReply = (sessionId: string, messageId?: string, options?: ReplyOptions) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index =
    messageId === undefined ? path.length - 1 : path.findIndex((m) => m.id === messageId)
  const question = path[index - 1]
  if (question?.role !== 'user' || path[index]?.role !== 'assistant') {
    return
  }
  const history = path.slice(0, index - 1)
  const reply = createReply(options)
  if (!reply) {
    return
  }
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, question.id, [reply]),
    updatedAt: Date.now(),
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history, question })
}

/** 编辑提问后新增同父版本，保留原文件；旧问题的所有回答与后续对话仍可切回。 */
export const editMessage = (sessionId: string, messageId: string, content: string): boolean => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return false
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return false
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const previous = path[index]
  const text = content.trim()
  if (previous?.role !== 'user' || (!text && previous.files.length === 0)) {
    return false
  }
  const question: UserMessage = {
    id: createId(),
    role: 'user',
    content: text,
    files: previous.files,
    createdAt: Date.now(),
  }
  const reply = createReply()
  if (!reply) {
    return false
  }
  updateSession(sessionId, (s) => ({
    ...appendBranch(s, path[index - 1]?.id ?? null, [question, reply]),
    updatedAt: Date.now(),
  }))
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index), question })
  return true
}

export const selectMessageVersion = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  if (getStreamController(sessionId)) {
    return
  }
  updateSession(sessionId, (session) => selectVersion(session, messageId))
  persist(sessionId)
}

/** 继续最后一条未完成的回答：保留原消息与开关，仅将新流的内容追加到原块之后。 */
export const continueReply = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const question = path.at(-2)
  const previous = path.at(-1)
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.id !== messageId ||
    !canContinueReply(previous)
  ) {
    return
  }
  const { search, providers, selection } = useSettings.getState()
  const chosen = replyModel(previous) ?? findModel(providers, selection)
  if (!chosen) {
    return
  }
  const previousEffort = previous.thinkingEffort ?? (previous.thinking ? 'default' : 'off')
  const effort = normalizeThinkingEffort(chosen.model, previousEffort)
  const reply: AssistantMessage = {
    ...previous,
    // 未记录请求配置的回复，续写时使用当前选择。
    providerId: previous.providerId ?? chosen.provider.id,
    model: previous.model ?? chosen.model.id,
    thinking: effort !== 'off',
    thinkingEffort: effort,
    search: previous.search ?? search,
    status: 'pending',
    stopReason: undefined,
    stopDetails: undefined,
    error: undefined,
  }
  updateReply(sessionId, reply)
  updateSession(sessionId, (s) => ({ ...s, updatedAt: Date.now() }))
  persist(sessionId)
  void streamReply(sessionId, reply, {
    history: path.slice(0, -2),
    question,
    prefix: toContinuationPrefix(previous),
  })
}

/** 附件补传失败后重试：保留原回答位置，重新补传并请求 */
export const retryUpload = (sessionId: string, messageId: string) => {
  if (get().importingHistory || deletingSessions.has(sessionId)) {
    return
  }
  const session = getSession(sessionId)
  if (!session || getStreamController(sessionId)) {
    return
  }
  const path = getVisibleMessages(session)
  const index = path.findIndex((message) => message.id === messageId)
  const question = path[index - 1]
  const previous = path[index]
  if (
    question?.role !== 'user' ||
    previous?.role !== 'assistant' ||
    previous.error?.kind !== 'upload'
  ) {
    return
  }
  const reply: AssistantMessage = { ...previous, status: 'pending', error: undefined }
  updateReply(sessionId, reply)
  persist(sessionId)
  void streamReply(sessionId, reply, { history: path.slice(0, index - 1), question })
}

type Request = { history: Message[]; question: UserMessage; prefix?: AssistantMessage }

/** 把独立 Search API 的结果组装成现有搜索块，复用步骤、来源面板与历史归档。 */

/**
 * 将 serverId 写回所有引用同一附件的消息。传入 null 会清除超限旧图的 ID，触发补传。
 * 尺寸标记随有效 ID 保存，因为本地保留的是原图，刷新后可以直接复用已检查的上传副本。
 */
const saveServerIds = (
  sessionId: string,
  serverIds: ReadonlyMap<string, string | null>,
  providerId: string
) => {
  if (serverIds.size === 0) {
    return
  }
  updateSession(sessionId, (session) => ({
    ...session,
    messages: session.messages.map((message) =>
      message.role === 'user' && message.files.some((file) => serverIds.has(file.id))
        ? {
            ...message,
            files: message.files.map((file) => {
              const serverId = serverIds.get(file.id)
              return serverId === undefined
                ? file
                : {
                    ...file,
                    serverId,
                    ...(serverId === null
                      ? { serverProviderId: null }
                      : { serverProviderId: providerId }),
                    imageSizeChecked: file.isImage && serverId !== null,
                  }
            }),
          }
        : message
    ),
  }))
  persist(sessionId)
}

/**
 * 附件的服务端 id：同一供应商已有 ID 直接用；正在上传的等待同一任务；否则读取本地原件补传。
 * 本地也没有原件（导入的文档附件只有元数据）时返回 null，该附件只展示、不进入请求。
 */
const ensureServerId = async (
  provider: UploadProvider,
  file: FileAttachment
): Promise<string | null> => {
  // 旧记录没有 serverProviderId，只可能来自内置 DeepSeek 的 Files API。
  const owner = file.serverProviderId ?? BUILTIN_PROVIDER_ID
  if (file.serverId && owner === provider.id) {
    return file.serverId
  }
  const task = useUploads.getState().tasks[file.id]
  if (task?.status === 'done' && task.providerId === provider.id) {
    return task.serverId
  }
  const blob = await db.loadFile(file.id)
  if (!blob) {
    return null
  }
  return uploadAttachment(provider, file.id, blob, file.name, file.isImage)
}

/** 用会话里的最新消息替换请求快照：重传前会重置附件的 serverId，快照必须跟着更新 */
const refreshRequest = (sessionId: string, request: Request): Request => {
  const session = getSession(sessionId)
  if (!session) {
    return request
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const pick = <T extends Message>(message: T): T =>
    (byId.get(message.id) as T | undefined) ?? message
  return {
    history: request.history.map(pick),
    question: pick(request.question),
    prefix: request.prefix,
  }
}

/** 读取附件本地原件：本次发送的原件还在内存里，历史附件从 IndexedDB 取。 */
const loadLocalFile = async (sessionId: string, fileId: string): Promise<Blob | undefined> =>
  pendingFiles.get(sessionId)?.find((file) => file.id === fileId)?.blob ?? db.loadFile(fileId)

/**
 * 支持内联图片的模型：本地原件转成 base64，按附件本地 id 索引。
 * 本轮与上下文轮次的图片都会携带，多轮追问能引用之前的图片；
 * 没有本地原件的导入附件、无法解码的图片不进入请求。
 */
const prepareInlineImages = async (
  sessionId: string,
  request: Request,
  signal: AbortSignal
): Promise<ExternalImages> => {
  const images = new Map<string, ImagePayload>()
  const files = [
    ...request.question.files,
    ...getContextRounds(request.history).flatMap(([user]) => user.files),
  ]
  for (const file of files) {
    if (!file.isImage || images.has(file.id)) {
      continue
    }
    throwIfAborted(signal)
    const blob = await loadLocalFile(sessionId, file.id)
    if (!blob) {
      continue
    }
    const image = await toImagePayload(blob, signal).catch(() => null)
    throwIfAborted(signal)
    if (image) {
      images.set(file.id, image)
    }
  }
  return images
}

/**
 * 发送前补齐附件的 serverId。
 * - 本轮提问的附件并行补齐，任一失败则整体失败，已成功的照常写回，重试时复用成功结果；
 * - 历史轮次（仅进入上下文的）中没有 serverId 的附件，多为导入的图片：从最新的消息往前逐张补传，
 *   失败静默跳过，该附件不进入本次请求，下次发送时再试。
 */
const prepareFiles = async (
  sessionId: string,
  request: Request,
  signal: AbortSignal,
  provider: Provider
) => {
  const epoch = historyEpoch
  // 服务端判定 file_id 失效时会清掉会话里的 serverId，先用最新消息替换请求快照，
  // 否则快照里仍是旧 id，补传会直接复用它。
  request = refreshRequest(sessionId, request)
  const upload = uploadProviderOf(provider)
  const serverIds = new Map<string, string>()
  // 停止生成立即生效；上传本身不取消（输入框与其他消息可能共用同一任务），完成后照常写回 serverId
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(getAbortReason(signal)), { once: true })
  })
  // 旧图片超限时先清除 ID，交给下方已有的附件补传流程。
  const files = [
    ...request.question.files,
    ...getContextRounds(request.history).flatMap(([user]) => user.files),
  ]
  const checked = await Promise.race([checkImageFileIds(files, signal), aborted])
  if (checked.size > 0) {
    saveServerIds(sessionId, checked, provider.id)
    request = refreshRequest(sessionId, request)
  }
  const uploads = Promise.allSettled(
    request.question.files.map(async (file) => {
      const serverId = await ensureServerId(upload, file)
      if (serverId && (serverId !== file.serverId || file.serverProviderId !== provider.id)) {
        serverIds.set(file.id, serverId)
      }
    })
  )
  void uploads.then(() => {
    if (epoch === historyEpoch) {
      saveServerIds(sessionId, serverIds, provider.id)
    }
  })
  const results = await Promise.race([uploads, aborted])
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) {
    throw failed.reason
  }

  const pending = new Map<string, FileAttachment>()
  for (const [user] of getContextRounds(request.history).reverse()) {
    for (const file of user.files) {
      if (
        (!file.serverId || (file.serverProviderId ?? BUILTIN_PROVIDER_ID) !== provider.id) &&
        !serverIds.has(file.id) &&
        !pending.has(file.id)
      ) {
        pending.set(file.id, file)
      }
    }
  }
  for (const file of pending.values()) {
    throwIfAborted(signal)
    try {
      const serverId = await Promise.race([ensureServerId(upload, file), aborted])
      if (serverId) {
        serverIds.set(file.id, serverId)
        saveServerIds(sessionId, new Map([[file.id, serverId]]), provider.id)
      }
    } catch {
      throwIfAborted(signal)
    }
  }

  // 用补齐后的会话重新取历史与提问，保证请求里都是 serverId
  const session = getSession(sessionId)
  const resolve = <T extends Message>(message: T): T =>
    (session?.messages.find((m) => m.id === message.id) as T | undefined) ?? message
  return {
    history: request.history.map(resolve),
    question: resolve(request.question),
    prefix: request.prefix,
  }
}

/** 本次请求实际会用到的服务端 file_id */
const collectServerFileIds = (request: Request): Set<string> => {
  const ids = new Set<string>()
  const add = (files: FileAttachment[]) => {
    for (const file of files) {
      if (file.serverId) {
        ids.add(file.serverId)
      }
    }
  }
  add(request.question.files)
  for (const [user] of getContextRounds(request.history)) {
    add(user.files)
  }
  return ids
}

/**
 * 服务端判定 file_id 失效时，清掉对应附件的 serverId 并丢弃旧的上传任务，
 * 下一次补齐会重新读取本地原件上传。报错里点名了 file_id 就只重置这些，
 * 没点名（如 invalid file_id）则重置本次请求用到的全部附件。
 */
const reuploadInvalidatedFiles = (sessionId: string, request: Request, error: unknown): boolean => {
  if (!(error instanceof ApiError) || !getFileErrorCode(error)) {
    return false
  }
  const mentioned = extractFileIds(error.message)
  // 重试时原始快照里还是上一轮已被清掉的 serverId，先换成会话里的最新消息
  const targets =
    mentioned.length > 0
      ? new Set(mentioned)
      : collectServerFileIds(refreshRequest(sessionId, request))
  const session = getSession(sessionId)
  if (targets.size === 0 || !session) {
    return false
  }
  const localIds: string[] = []
  const messages = session.messages.map((message) => {
    if (message.role !== 'user') {
      return message
    }
    let changed = false
    const files = message.files.map((file) => {
      if (!file.serverId || !targets.has(file.serverId)) {
        return file
      }
      localIds.push(file.id)
      changed = true
      return { ...file, serverId: null, serverProviderId: null }
    })
    return changed ? { ...message, files } : message
  })
  if (localIds.length === 0) {
    return false
  }
  updateSession(sessionId, (current) => ({ ...current, messages }))
  // 上传任务里可能还留着同一个失效的 serverId，清掉后 ensureServerId 才会重新上传
  localIds.forEach(cancelUpload)
  persist(sessionId)
  return true
}

/** 重传前的退避等待；停止生成时立即返回，由调用方按已停止收尾 */
const waitForRetry = (attempt: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      FILE_RETRY_BASE_DELAY * 2 ** attempt
    )
    signal.addEventListener('abort', onAbort, { once: true })
  })

/**
 * 请求并消费流：先按模型能力补齐附件，再发请求；流式增量按动画帧刷新内存，完成、失败或停止后落盘。
 * 支持 Files API 的模型补齐 serverId，支持图片的模型把本地原件转成 base64；附件失败时回复记为 upload 错误，可重试。
 * 服务端判定 file_id 失效时重新补传后重发，退避重试且次数有上限，超过则按原始报错收尾。
 */
const streamReply = async (sessionId: string, initial: AssistantMessage, request: Request) => {
  const selected = replyModel(initial)
  if (!selected) {
    updateReply(sessionId, {
      ...initial,
      status: 'error',
      error: { kind: 'protocol', message: '', localMessage: { key: 'modelUnavailable' } },
    })
    persist(sessionId)
    return
  }
  const { provider, model } = selected
  rememberSessionModel(sessionId, { providerId: provider.id, modelId: model.id })
  const thinkingEffort = normalizeThinkingEffort(
    model,
    initial.thinkingEffort ?? (initial.thinking ? 'default' : 'off')
  )
  const thinking = thinkingEffort !== 'off'
  if (initial.thinking !== thinking || initial.thinkingEffort !== thinkingEffort) {
    initial = { ...initial, thinking, thinkingEffort }
  }
  if (!providerReady(provider)) {
    updateReply(sessionId, {
      ...initial,
      status: 'error',
      error: { kind: 'protocol', message: '', localMessage: { key: 'providerKeyMissing' } },
    })
    persist(sessionId)
    return
  }
  const controller = new AbortController()
  const capabilities = model.capabilities
  const anthropic = model.protocol === 'anthropic-messages'
  const usesFiles = anthropic && capabilities.files
  const usesInlineImages = !usesFiles && capabilities.images
  const usesServerTools = anthropic && (capabilities.search || capabilities.readLinks)
  // 内置 DeepSeek 保持官方既有行为；其他供应商仅在开启搜索时声明网页工具。
  const usesWebTools = provider.source === 'builtin' || initial.search === true
  // 支持标题扩展的模型沿用智能标题；其他模型留下的时间标题也允许被替换。
  const titleSession = getSession(sessionId)
  /** 会话建立时固定的系统提示词；没有快照的会话使用默认提示词。 */
  const systemPrompt = titleSession?.settings?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT
  const timestampTitle = titleSession ? formatSessionTitle(titleSession.createdAt) : null
  const needsTitle =
    anthropic &&
    capabilities.title &&
    (!titleSession?.title || (timestampTitle !== null && titleSession.title === timestampTitle))
  if (needsTitle) {
    titleRequests.add(controller)
  }
  set((state) => ({ streaming: { ...state.streaming, [sessionId]: controller } }))
  // 标题请求先于正式对话请求发出，与回答并行；只有首条消息的时间标题需要替换。
  if (model.protocol === 'openai-completions' && !capabilities.title) {
    void generateSessionTitle(sessionId, initial.id, request.question, provider, model)
  }
  let reply = initial
  let frame = 0
  /** 当前请求的 message ID 与发出时间；费用按这两项去重和计价。 */
  let requestId: string | undefined
  let requestAt = 0
  /** 本轮请求首个内容块到达时间；吞吐量只计算首 token 之后的解码阶段。 */
  let firstTokenAt = 0
  const flush = () => {
    cancelAnimationFrame(frame)
    frame = 0
    updateReply(sessionId, reply)
  }
  streamFlushes.set(sessionId, flush)

  try {
    for (let attempt = 0; ; attempt += 1) {
      /** 附件补齐前出错属于上传失败，请求还没有发出 */
      let preparing = true
      let receivedContent = false
      try {
        // 支持 Files API 的模型补齐 serverId；其他模型不回传文件块，图片由本地原件转成 base64。
        const prepared = usesFiles
          ? await prepareFiles(sessionId, request, controller.signal, provider)
          : refreshRequest(sessionId, request)
        const images: ExternalImages = usesInlineImages
          ? await prepareInlineImages(sessionId, prepared, controller.signal)
          : new Map()
        preparing = false
        // 附件就绪后获取本轮信息；续写沿用原回答快照，重新生成的快照独立保存。
        // 不支持 latest_reminder 的模型不生成也不写入本机快照。
        const latestReminder =
          anthropic && capabilities.latestReminder
            ? prepared.prefix
              ? prepared.prefix.latestReminder
              : createLatestReminder(useSettings.getState())
            : undefined
        reply = { ...reply, latestReminder }
        updateReply(sessionId, reply)
        persist(sessionId)
        const messages = toRequestMessages(prepared.history, prepared.question, {
          files: usesFiles,
          images: usesInlineImages,
          serverTools: usesServerTools,
          webTools: usesServerTools && usesWebTools,
          thinking,
          imagesMap: images,
          latestReminder,
          prefix: prepared.prefix,
        })
        const maxTokens = model.maxTokens ?? DEFAULT_MAX_TOKENS
        const reasoningEffort = thinkingEffortValue(model, thinkingEffort)
        const serverToolList = usesServerTools
          ? serverTools(model, initial.search ?? false, usesWebTools)
          : []
        const openAIMessages = toOpenAIMessages(messages)
        const searchKey = getDeepSeekApiKey()
        const toolExecutors: ToolExecutor[] = []
        // 网页工具按搜索开关声明；其他客户端工具不受该开关影响。
        if (!anthropic && searchKey && usesWebTools) {
          toolExecutors.push(webFetchTool)
          if (initial.search === true) {
            toolExecutors.push(webSearchTool)
          }
        }
        const usedTools = new Set<string>()
        let toolRound = 0
        let searchRound = 0
        const MAX_TOOL_ROUNDS = 20
        const MAX_SEARCH_ROUNDS = 6

        const consume = async (events: AsyncGenerator<MessageStreamEvent>) => {
          const blockIndexes = new Map<number, number>()
          for await (const event of events) {
            if (event.type === 'message_start') {
              requestId = event.message.id
            }
            receivedContent ||= event.type === 'content_block_start'
            if (firstTokenAt === 0 && event.type === 'content_block_start') {
              firstTokenAt = Date.now()
            }
            if (
              event.type === 'message_delta' &&
              (event.delta.stop_reason === 'end_turn' ||
                event.delta.stop_reason === 'max_tokens') &&
              event.delta.title?.trim() &&
              titleRequests.has(controller) &&
              !controller.signal.aborted &&
              !get().importingHistory
            ) {
              const title = event.delta.title.trim()
              updateSession(sessionId, (session) => {
                const timestampTitle = formatSessionTitle(session.createdAt)
                return !session.title ||
                  (timestampTitle !== null && session.title === timestampTitle)
                  ? { ...session, title }
                  : session
              })
              titleRequests.delete(controller)
            }
            reply = applyEvent(reply, event, Date.now(), blockIndexes)
            if (document.visibilityState === 'hidden') {
              flush()
            } else {
              frame ||= requestAnimationFrame(flush)
            }
          }
        }

        if (model.protocol === 'anthropic-messages') {
          requestAt = Date.now()
          requestId = undefined
          firstTokenAt = 0
          await consume(
            streamAnthropicMessage(
              model.baseUrl ?? provider.baseUrl,
              provider.apiKey ?? '',
              {
                model: model.id,
                ...(provider.source === 'builtin' ? {} : { max_tokens: maxTokens }),
                system: systemPrompt,
                messages,
                ...(capabilities.thinking
                  ? {
                      thinking: thinking
                        ? {
                            type: 'enabled' as const,
                            ...(provider.source === 'builtin'
                              ? {}
                              : {
                                  budget_tokens: Math.min(
                                    THINKING_BUDGET,
                                    Math.max(1, maxTokens - 1)
                                  ),
                                }),
                          }
                        : { type: 'disabled' as const },
                    }
                  : {}),
                ...(thinking && reasoningEffort !== undefined
                  ? { output_config: { effort: reasoningEffort } }
                  : {}),
                ...(serverToolList.length > 0 ? { tools: serverToolList } : {}),
                ...(capabilities.safetyCheck ? { safety_check: SAFETY_CHECK } : {}),
                ...(titleRequests.has(controller) ? { title: { enabled: true } } : {}),
              },
              controller.signal,
              { version: provider.source !== 'builtin' }
            )
          )
          reply = settleReply(reply, 'done', Date.now())
          break
        }

        for (;;) {
          let toolCalls: OpenAIToolCall[] = []
          requestAt = Date.now()
          requestId = undefined
          firstTokenAt = 0
          await consume(
            streamOpenAIMessage(
              model.baseUrl ?? provider.baseUrl,
              provider.apiKey ?? '',
              {
                model: model.id,
                messages: [
                  {
                    role: 'system',
                    content:
                      usedTools.size > 0
                        ? [
                            systemPrompt,
                            ...toolExecutors.flatMap((tool) =>
                              usedTools.has(tool.definition.function.name) && tool.systemPrompt
                                ? [tool.systemPrompt]
                                : []
                            ),
                          ].join('\n\n')
                        : systemPrompt,
                  },
                  ...openAIMessages,
                ],
                max_tokens: maxTokens,
                ...openAIThinkingParams(provider, model, thinkingEffort),
                ...(toolExecutors.length > 0
                  ? {
                      tools: toolExecutors.map((tool) => tool.definition),
                      tool_choice: 'auto' as const,
                    }
                  : {}),
                stream_options: { include_usage: true },
              },
              controller.signal,
              (calls) => {
                toolCalls = calls
              }
            )
          )
          if (toolExecutors.length === 0 || toolCalls.length === 0) {
            reply = settleReply(reply, 'done', Date.now())
            break
          }
          if (toolRound >= MAX_TOOL_ROUNDS) {
            reply = settleReply(reply, 'error', Date.now(), {
              kind: 'protocol',
              message: 'tool loop exceeded',
            })
            break
          }
          if (toolCalls.some((call) => call.function.name === 'web_search')) {
            if (searchRound >= MAX_SEARCH_ROUNDS) {
              reply = settleReply(reply, 'error', Date.now(), {
                kind: 'protocol',
                message: 'web search loop exceeded',
              })
              break
            }
            searchRound += 1
          }
          toolRound += 1
          const endedAt = Date.now()
          reply = withReplyCost(
            reply,
            model.cost ?? null,
            requestId,
            requestAt,
            requestAt > 0 ? endedAt - requestAt : undefined,
            firstTokenAt > 0 ? endedAt - firstTokenAt : undefined
          )
          requestId = undefined
          requestAt = 0
          firstTokenAt = 0
          const executed = await executeToolCalls(
            toolCalls,
            toolExecutors,
            { apiKey: searchKey ?? '', originalQuestion: prepared.question.content },
            controller.signal,
            (blocks) => {
              reply = { ...reply, blocks: [...reply.blocks, ...blocks] }
              updateReply(sessionId, reply)
              flush()
              persist(sessionId)
            }
          )
          openAIMessages.push(...executed.messages)
          reply = {
            ...reply,
            blocks: [...reply.blocks, ...executed.blocks],
            ...(executed.costs.length > 0
              ? { toolCosts: [...(reply.toolCosts ?? []), ...executed.costs] }
              : {}),
          }
          for (const name of executed.used) {
            usedTools.add(name)
          }
          updateReply(sessionId, reply)
          persist(sessionId)
        }
        break
      } catch (error) {
        if (controller.signal.aborted) {
          reply = settleReply(reply, 'stopped', Date.now())
          break
        }
        if (preparing) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'upload',
            message: '',
            localMessage: describeUploadError(error),
            retryable: isRetryableApiError(error),
          })
          break
        }
        // 附件失效：重新补传后重发。收到过内容块（含丢弃的客户端工具）后不自动重发。
        if (
          attempt < FILE_RETRY_LIMIT &&
          usesFiles &&
          !receivedContent &&
          reuploadInvalidatedFiles(sessionId, request, error)
        ) {
          // 失败请求可能已经产生用量，先记账再重发；下一请求用自己的 ID 单独记录。
          const failedAt = Date.now()
          reply = withReplyCost(
            reply,
            model.cost ?? null,
            requestId,
            requestAt,
            requestAt > 0 ? failedAt - requestAt : undefined,
            firstTokenAt > 0 ? failedAt - firstTokenAt : undefined
          )
          requestId = undefined
          requestAt = 0
          firstTokenAt = 0
          await waitForRetry(attempt, controller.signal)
          if (controller.signal.aborted) {
            reply = settleReply(reply, 'stopped', Date.now())
            break
          }
          continue
        }
        if (error instanceof ApiError && error.kind === 'interrupted' && reply.stopReason) {
          // 已收到 message_delta 的结束原因，只是缺了结尾的 message_stop
          reply = settleReply(reply, 'done', Date.now())
        } else if (error instanceof ApiError) {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: error.kind,
            message: error.message,
            status: error.status,
            localMessage: error.localMessage,
          })
        } else {
          reply = settleReply(reply, 'error', Date.now(), {
            kind: 'protocol',
            message: error instanceof Error ? error.message : String(error),
          })
        }
        break
      }
    }
  } finally {
    titleRequests.delete(controller)
    streamFlushes.delete(sessionId)
    cancelAnimationFrame(frame)
    if (!anthropic) {
      reply = withSearchCitations(reply)
    }
    // 结束时记录总耗时与首 token 后的解码耗时；吞吐量使用后者。
    const finishedAt = Date.now()
    reply = withReplyCost(
      reply,
      model.cost ?? null,
      requestId,
      requestAt,
      requestAt > 0 ? finishedAt - requestAt : undefined,
      firstTokenAt > 0 ? finishedAt - firstTokenAt : undefined
    )
    // 标题请求与回答并行，费用在本轮收尾时并入回复；晚于收尾返回的由标题请求自己追加。
    const pendingTitles = pendingTitleCosts.get(sessionId)
    if (pendingTitles) {
      pendingTitleCosts.delete(sessionId)
      for (const cost of pendingTitles) {
        reply = withReplyCost(
          reply,
          model.cost ?? null,
          cost.requestId,
          cost.at,
          cost.durationMs,
          undefined,
          { usage: cost.usage, title: true }
        )
      }
    }
    updateReply(sessionId, reply)
    set((state) => ({
      streaming: Object.fromEntries(
        Object.entries(state.streaming).filter(([id]) => id !== sessionId)
      ),
    }))
    const session = getSession(sessionId)
    const saving = persist(sessionId)
    // 本轮已经入账，保存后刷新余额并增量更新累计花费。
    void refreshBalance()
    void saving.then(() => {
      const summary = get().sessions.find((item) => item.id === sessionId)
      if (session && summary && summary.updatedAt === session.updatedAt) {
        updateSessionUsage(session)
      }
    })
  }
}
