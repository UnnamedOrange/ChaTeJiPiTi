import type { OpenAITool, OpenAIToolCall } from '../../api/types.js'
import type { ReplyBlock, ToolCost } from '../types.js'

/** 一个工具的执行结果：返回给模型的工具内容，以及本地消息里需要保存的块。 */
export type ToolExecution = {
  content: string
  blocks?: ReplyBlock[]
  /** 客户端直接调用外部 API 成功时产生的一次按次计费。 */
  cost?: ToolCost
}

/** 工具执行前先展示的进行中块；id 用于和完成后的结果块配对。 */
export type ToolProgress = {
  id: string
  blocks: ReplyBlock[]
}

/** 一次工具执行所需的运行时上下文，不暴露具体工具实现。 */
export type ToolContext = {
  apiKey: string
  originalQuestion: string
}

/** 与聊天协议无关的工具执行器；新增工具只需实现这个接口并注册。 */
export type ToolExecutor = {
  definition: OpenAITool
  /** 工具出现在请求中时注入的系统提示词；没有则为空。 */
  systemPrompt?: string
  /** 调用开始时先写入的块，让等待中的网页读取或搜索立即可见。 */
  pending?(call: OpenAIToolCall): ToolProgress | undefined
  execute(
    call: OpenAIToolCall,
    context: ToolContext,
    signal: AbortSignal,
    progress?: ToolProgress
  ): Promise<ToolExecution>
}
