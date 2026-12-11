import type { SpeechCost } from './types.js'

/** 语音输入发生在提问提交前，先按会话暂存，随该轮回答一起落入会话费用。 */
const pending = new Map<string | null, SpeechCost[]>()

export const addPendingSpeechCost = (sessionId: string | null, cost: SpeechCost) => {
  pending.set(sessionId, [...(pending.get(sessionId) ?? []), cost])
}

/** 取出并清空该会话待入账的语音输入费用。 */
export const takePendingSpeechCosts = (sessionId: string | null): SpeechCost[] => {
  const costs = pending.get(sessionId)
  pending.delete(sessionId)
  return costs ?? []
}
