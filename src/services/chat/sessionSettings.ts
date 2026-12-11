import {
  DEFAULT_SELECTION,
  isThinkingEffort,
  type ModelSelection,
  type ThinkingEffort,
} from '../providers.js'
import { getVisibleMessages } from './branches.js'
import type { AssistantMessage, Session, SessionSettings } from './types.js'

type StoredSettings = Partial<SessionSettings> & { mode?: unknown }

const isSelection = (value: unknown): value is ModelSelection =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as ModelSelection).providerId === 'string' &&
  typeof (value as ModelSelection).modelId === 'string'

const effortOf = (thinking: boolean | undefined, effort: unknown): ThinkingEffort =>
  isThinkingEffort(effort) ? effort : thinking === true ? 'default' : 'off'

/**
 * 会话最近使用的模型选择：有记录时直接取，旧会话按当前分支最后一条回答的请求设置推断。
 * 旧版本只记录了对话模式与模型名，无法可靠还原供应商，回退到默认 DeepSeek 选择。
 */
export const getSessionSettings = (session: Session): SessionSettings | undefined => {
  const stored = session.settings as StoredSettings | undefined
  if (stored?.selection && isSelection(stored.selection)) {
    const thinkingEffort = effortOf(stored.thinking, stored.thinkingEffort)
    return {
      thinking: thinkingEffort !== 'off',
      thinkingEffort,
      search: stored.search === true,
      selection: stored.selection,
      ...(stored.systemPrompt === undefined ? {} : { systemPrompt: stored.systemPrompt }),
    }
  }
  let reply: AssistantMessage | undefined
  for (const message of getVisibleMessages(session)) {
    if (message.role === 'assistant') {
      reply = message
    }
  }
  if (!reply && stored === undefined) {
    return undefined
  }
  const selection: ModelSelection =
    reply?.providerId && reply.model
      ? { providerId: reply.providerId, modelId: reply.model }
      : reply?.model
        ? { providerId: DEFAULT_SELECTION.providerId, modelId: reply.model }
        : DEFAULT_SELECTION
  const thinkingEffort = effortOf(
    stored?.thinking ?? reply?.thinking,
    stored?.thinkingEffort ?? reply?.thinkingEffort
  )
  return {
    thinking: thinkingEffort !== 'off',
    thinkingEffort,
    search: stored?.search ?? reply?.search ?? false,
    selection,
    ...(stored?.systemPrompt === undefined ? {} : { systemPrompt: stored.systemPrompt }),
  }
}
