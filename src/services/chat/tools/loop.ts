import type { OpenAIMessageParam, OpenAIToolCall } from '../../api/types.js'
import type { ReplyBlock, ToolCost } from '../types.js'
import type { ToolContext, ToolExecutor } from './types.js'

/** 执行一轮所有工具调用，返回完整的 assistant.tool_calls 与 tool 结果消息。 */
export const executeToolCalls = async (
  calls: readonly OpenAIToolCall[],
  tools: readonly ToolExecutor[],
  context: ToolContext,
  signal: AbortSignal,
  onPending?: (blocks: ReplyBlock[]) => void
): Promise<{
  messages: OpenAIMessageParam[]
  blocks: ReplyBlock[]
  used: string[]
  costs: ToolCost[]
}> => {
  const byName = new Map(tools.map((tool) => [tool.definition.function.name, tool]))
  const messages: OpenAIMessageParam[] = [
    { role: 'assistant', content: null, tool_calls: [...calls] },
  ]
  const blocks: ReplyBlock[] = []
  const used: string[] = []
  const costs: ToolCost[] = []
  for (const call of calls) {
    const tool = byName.get(call.function.name)
    const progress = tool?.pending?.(call)
    if (progress && progress.blocks.length > 0) {
      onPending?.(progress.blocks)
    }
    const execution = tool
      ? await tool.execute(call, context, signal, progress)
      : { content: 'Unknown tool.' }
    if (tool) {
      used.push(call.function.name)
    }
    messages.push({ role: 'tool', tool_call_id: call.id, content: execution.content })
    if (execution.blocks) {
      blocks.push(...execution.blocks)
    }
    if (execution.cost) {
      costs.push(execution.cost)
    }
  }
  return { messages, blocks, used, costs }
}
