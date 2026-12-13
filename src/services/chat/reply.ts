import type {
  AssistantBlockParam,
  FileBlockParam,
  ImageBlockParam,
  MessageParam,
  MessageStreamEvent,
  OpenAIImagePart,
  OpenAIMessageParam,
  OpenAITextPart,
  OutputBlockStart,
  TextBlockParam,
} from '../api/types.js'
import type { ImagePayload } from '../../utils/imagePayload.js'
import type {
  AssistantMessage,
  FileAttachment,
  Message,
  ReplyBlock,
  ReplyStatus,
  UserMessage,
} from './types.js'

/** 支持内联图片的模型使用本地原件转出的 base64，按附件的本地 id 索引。 */
export type ExternalImages = ReadonlyMap<string, ImagePayload>

/**
 * 文件按 Files API 的 file_id（附件的 serverId）引用：图片用 image 块，其余用 document 块。
 * 发送前 streamReply 会先补齐 serverId；仍为 null 的是本地没有原件的附件，不进入请求。
 */
const toFileBlocks = (files: FileAttachment[]): FileBlockParam[] =>
  files.flatMap(({ serverId, isImage }) =>
    serverId
      ? [
          {
            type: isImage ? 'image' : 'document',
            source: { type: 'file', file_id: serverId },
          },
        ]
      : []
  )

/** 不支持 Files API 但支持图片的模型：按本地 id 取出内联图片块，文档等其余附件丢弃。 */
const toInlineImageBlocks = (files: FileAttachment[], images: ExternalImages) =>
  files.flatMap((file): ImageBlockParam[] => {
    const image = file.isImage ? images.get(file.id) : undefined
    return image
      ? [
          {
            type: 'image',
            source: { type: 'base64', media_type: image.mediaType, data: image.data },
          },
        ]
      : []
  })

/** 只有 base64 图片块能进入外部请求；file 来源的图片块与 document 块是 Files API 专用。 */
const isInlineImage = (block: {
  type: string
  source?: { type: string }
}): block is ImageBlockParam => block.type === 'image' && block.source?.type === 'base64'

const toReplyBlock = (block: OutputBlockStart, now: number): ReplyBlock | null => {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text, citations: block.citations ?? [] }
    case 'thinking':
      return {
        type: 'thinking',
        thinking: block.thinking,
        signature: block.signature,
        startedAt: now,
      }
    case 'server_tool_use':
    case 'web_search_tool_result':
    case 'web_fetch_tool_result':
      return block
    default:
      return null
  }
}

const updateBlock = (
  reply: AssistantMessage,
  index: number,
  update: (block: ReplyBlock) => ReplyBlock
): AssistantMessage => {
  const block = reply.blocks[index]
  if (!block) {
    return reply
  }
  const blocks = [...reply.blocks]
  blocks[index] = update(block)
  return { ...reply, blocks }
}

/**
 * 把一个流式事件合并进回复：只追加可识别的内容块，用本次请求的临时索引映射处理增量。
 * 跳过的块不占位；续写直接追加到已有内容之后，message_delta 更新结束原因与累计用量。
 */
export const applyEvent = (
  reply: AssistantMessage,
  event: MessageStreamEvent,
  now: number,
  blockIndexes: Map<number, number>
): AssistantMessage => {
  const next: AssistantMessage =
    reply.status === 'streaming' ? reply : { ...reply, status: 'streaming' }
  switch (event.type) {
    case 'message_start':
      // 新请求开始时重置用量；OpenAI 协议的首个事件不带用量，保留旧值会让本次请求
      // 在未返回 usage 时被按上一次请求的用量重复计费。
      return { ...next, usage: event.message.usage }
    case 'content_block_start': {
      blockIndexes.delete(event.index)
      const block = toReplyBlock(event.content_block, now)
      if (!block) {
        // 客户端工具内容不保存；未完成的工具往返也不能作为续写前缀。
        return event.content_block.type === 'tool_use' ? { ...next, prefix: false } : next
      }
      blockIndexes.set(event.index, next.blocks.length)
      return { ...next, blocks: [...next.blocks, block] }
    }
    case 'content_block_delta': {
      const index = blockIndexes.get(event.index)
      if (index === undefined) {
        return next
      }
      const { delta } = event
      return updateBlock(next, index, (block) => {
        if (block.type === 'text' && delta.type === 'text_delta') {
          return { ...block, text: block.text + delta.text }
        }
        if (block.type === 'thinking' && delta.type === 'thinking_delta') {
          return { ...block, thinking: block.thinking + delta.thinking }
        }
        if (block.type === 'thinking' && delta.type === 'signature_delta') {
          return { ...block, signature: (block.signature ?? '') + delta.signature }
        }
        if (block.type === 'text' && delta.type === 'citations_delta') {
          return { ...block, citations: [...(block.citations ?? []), delta.citation] }
        }
        return block
      })
    }
    case 'content_block_stop': {
      const index = blockIndexes.get(event.index)
      if (index === undefined) {
        return next
      }
      blockIndexes.delete(event.index)
      return updateBlock(next, index, (block) =>
        block.type === 'thinking' && block.startedAt !== undefined && block.endedAt === undefined
          ? { ...block, endedAt: now }
          : block
      )
    }
    case 'message_delta':
      return {
        ...next,
        stopReason: event.delta.stop_reason,
        stopDetails: event.delta.stop_details,
        usage: event.usage ?? next.usage,
      }
    default:
      return next
  }
}

/**
 * 回复结束：未结束的思考块以当前时间收尾。
 * 安全拒绝（stop_reason: refusal）时已下发的思考与正文不能撤回，按协议要求由客户端丢弃，只保留工具块。
 */
export const settleReply = (
  reply: AssistantMessage,
  status: Extract<ReplyStatus, 'done' | 'stopped' | 'error'>,
  now: number,
  error?: AssistantMessage['error']
): AssistantMessage => ({
  ...reply,
  status,
  error,
  blocks: reply.blocks.flatMap((block): ReplyBlock[] => {
    if (reply.stopReason === 'refusal' && (block.type === 'thinking' || block.type === 'text')) {
      return []
    }
    return block.type === 'thinking' && block.startedAt !== undefined && block.endedAt === undefined
      ? [{ ...block, endedAt: now }]
      : [block]
  }),
})

/** 回复里所有文本块拼起来，用于复制与判断是否有回答 */
export const getReplyText = (reply: AssistantMessage) =>
  reply.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')

/**
 * 被停止、正常达到输出上限或出错中断的回复可续写。
 * 末条限制由调用方判断，安全拒绝与模板提示不能作为续写前缀。
 * 客户端工具调用未完成时不能续写；报错中断的回复可能停在工具轮次上，
 * 其 stopReason 与工具块记录的是被中断的那一轮，续写前缀会剔除工具块，因此放行。
 */
export const canContinueReply = (reply: AssistantMessage): boolean => {
  const interrupted = reply.status === 'error'
  if (
    !reply.prefix ||
    reply.stopReason === 'refusal' ||
    (!interrupted && reply.stopReason === 'tool_use') ||
    reply.blocks.some((block) => block.type === 'text' && block.isTemplate) ||
    (!interrupted &&
      reply.blocks.some(
        (block) =>
          block.type === 'server_tool_use' ||
          block.type === 'web_search_tool_result' ||
          block.type === 'web_fetch_tool_result'
      ))
  ) {
    return false
  }
  return (
    reply.status === 'stopped' ||
    reply.status === 'error' ||
    (reply.status === 'done' && reply.stopReason === 'max_tokens')
  )
}

/**
 * 续写前缀只保留正文与思考：客户端搜索等工具块不随请求回传，
 * 服务端工具块则要求调用与结果成对，从错误中断的回复里剔除可以避免孤立工具块。
 */
export const toContinuationPrefix = (reply: AssistantMessage): AssistantMessage => ({
  ...reply,
  blocks: reply.blocks.filter((block) => block.type === 'text' || block.type === 'thinking'),
})

/**
 * 已结束或停止且有回答文本的回复才放进上下文；被安全拒绝的轮次不回传。
 * 服务端模板提示不进入上下文。
 */
const isUsableReply = (message: Message): message is AssistantMessage =>
  message.role === 'assistant' &&
  (message.status === 'done' || message.status === 'stopped') &&
  message.stopReason !== 'refusal' &&
  !message.blocks.some((block) => block.type === 'text' && block.isTemplate) &&
  getReplyText(message) !== ''

/** 构造一类模型请求所需的上下文开关。 */
export type RequestMessageOptions = {
  /** Files API：附件按服务端 file_id 引用。 */
  files: boolean
  /** 内联图片：附件从本地原件转成 base64。 */
  images: boolean
  /** 服务端工具与 latest_reminder 扩展。 */
  serverTools: boolean
  /** 是否允许网页工具块进入请求；内置 DeepSeek 始终允许，其他供应商随搜索开关。 */
  webTools: boolean
  /** 续写时是否保留本轮思考。 */
  thinking: boolean
  imagesMap?: ExternalImages
  latestReminder?: string
  prefix?: AssistantMessage
}

/** 当前模型允许发送的附件块；Files API 优先于内联图片。 */
const userBlocks = (
  user: UserMessage,
  options: RequestMessageOptions
): (FileBlockParam | ImageBlockParam)[] =>
  options.files
    ? toFileBlocks(user.files)
    : options.images
      ? toInlineImageBlocks(user.files, options.imagesMap ?? new Map())
      : []

/** 有可发送附件时用内容块数组：先附件后文本。 */
const toUserParam = (user: UserMessage, options: RequestMessageOptions): MessageParam => {
  const blocks = userBlocks(user, options)
  return blocks.length === 0
    ? { role: 'user', content: user.content }
    : {
        role: 'user',
        content: [
          ...blocks,
          ...(user.content ? [{ type: 'text' as const, text: user.content }] : []),
        ],
      }
}

/**
 * assistant 的内容块按历史与续写场景转换：
 * - 历史思考及其签名不回传；开启思考时续写只保留本轮非空白思考及其签名；
 * - 文本块去掉 citations（服务端忽略）。相邻文本直接拼接，被思考或工具隔开的文本用空行连接；
 *   省略历史思考后仍保留其前后正文的空行；
 * - 工具调用和结果只在允许网页工具时保留，且仅限 read_link；
 * - 阅读链接结果原样回传，保留 signature：服务端解密后将页面拼回该轮提问末尾；
 * - 调用与结果必须成对回传，错误中断的轮次可能只留下其中一侧，孤立的块直接跳过。
 */
const toAssistantParam = (
  { blocks }: AssistantMessage,
  prefix: boolean,
  thinking: boolean,
  webTools: boolean
): Extract<MessageParam, { role: 'assistant' }> => {
  const content: AssistantBlockParam[] = []
  // 成功阅读的网页靠签名恢复正文；缺少有效签名时，调用与结果都不回传。
  const unsignedReadLinks = new Set(
    webTools
      ? blocks.flatMap((block) =>
          block.type === 'web_fetch_tool_result' &&
          block.kind === 'read_link' &&
          block.content.type === 'web_fetch_result' &&
          !block.signature?.trim()
            ? [block.tool_use_id]
            : []
        )
      : []
  )
  const readLinkUses = new Set<string>()
  const readLinkResults = new Set<string>()
  if (webTools) {
    for (const block of blocks) {
      if (block.type === 'server_tool_use' && block.kind === 'read_link') {
        readLinkUses.add(block.id)
      } else if (block.type === 'web_fetch_tool_result' && block.kind === 'read_link') {
        readLinkResults.add(block.tool_use_id)
      }
    }
  }
  /** 正在拼接的文本块；遇到任何非文本块（含不回传的思考块）就结束 */
  let text: TextBlockParam | null = null
  for (const block of blocks) {
    // 空思考不改变续写位置，也不应把两段正文隔开，导致后端额外插入空行。
    if (prefix && block.type === 'thinking' && !block.thinking.trim()) {
      continue
    }
    if (block.type === 'text') {
      if (text) {
        text.text += block.text
      } else {
        const previous = content.at(-1)
        text = {
          type: 'text',
          text: `${previous?.type === 'text' ? '\n\n' : ''}${block.text}`,
        }
        content.push(text)
      }
      continue
    }
    text = null
    if (prefix && thinking && block.type === 'thinking') {
      // 续写保留本轮思考，历史轮次的思考省略。
      const { type, thinking, signature } = block
      content.push({ type, thinking, signature: signature ?? '' })
    } else if (
      webTools &&
      block.type === 'server_tool_use' &&
      block.kind === 'read_link' &&
      readLinkResults.has(block.id) &&
      !unsignedReadLinks.has(block.id)
    ) {
      const { type, id, name, input, kind } = block
      content.push({ type, id, name, input, kind })
    } else if (
      webTools &&
      block.type === 'web_fetch_tool_result' &&
      block.kind === 'read_link' &&
      readLinkUses.has(block.tool_use_id) &&
      !unsignedReadLinks.has(block.tool_use_id)
    ) {
      content.push(block)
    }
  }
  return {
    role: 'assistant',
    content: content.filter((block) => block.type !== 'text' || block.text !== ''),
  }
}

/** 历史中会进入请求上下文的轮次：提问后紧跟可用回答的才保留 */
export const getContextRounds = (history: Message[]): [UserMessage, AssistantMessage][] => {
  const rounds: [UserMessage, AssistantMessage][] = []
  for (let i = 0; i + 1 < history.length; i++) {
    const [user, reply] = [history[i], history[i + 1]]
    if (user.role === 'user' && isUsableReply(reply)) {
      rounds.push([user, reply])
      i++
    }
  }
  return rounds
}

/**
 * 续写时作为末尾 assistant 回传；没有非空白正文或有效思考时返回 null，
 * 直接重发原问题，避免服务端拒绝空 Prefill。
 */
const toPrefixParam = (prefix: AssistantMessage, thinking: boolean, webTools: boolean) => {
  const assistant = toAssistantParam(prefix, true, thinking, webTools)
  return assistant.content.some(
    (block) =>
      (block.type === 'text' && block.text.trim()) ||
      (block.type === 'thinking' && block.thinking.trim())
  )
    ? assistant
    : null
}

/**
 * 把会话转成请求的 messages：只保留「提问 + 有回答的回复」成对的轮次，最后接上本轮提问。
 * 失败或没有回答的轮次不进上下文。附件、服务端扩展、网页工具与思考都按模型能力裁剪。
 */
export const toRequestMessages = (
  history: Message[],
  question: UserMessage,
  options: RequestMessageOptions
): MessageParam[] => {
  const messages: MessageParam[] = []
  let previousReminder: string | undefined
  const appendReminder = (reminder: string | undefined) => {
    // 仅在当前分支首次出现或内容变化时插入快照；缺少快照的消息保持原有内容。
    if (options.serverTools && reminder && reminder !== previousReminder) {
      messages.push({ role: 'latest_reminder', content: reminder })
      previousReminder = reminder
    }
  }
  for (const [user, reply] of getContextRounds(history)) {
    // 历史提问没有文字、也没有当前模型可发送的附件时，连同回答一起省略。
    if (!user.content && userBlocks(user, options).length === 0) {
      continue
    }
    appendReminder(reply.latestReminder)
    messages.push(
      toUserParam(user, options),
      toAssistantParam(reply, false, false, options.webTools)
    )
  }
  appendReminder(options.latestReminder)
  messages.push(toUserParam(question, options))
  if (options.prefix?.prefix) {
    const assistant = toPrefixParam(options.prefix, options.thinking, options.webTools)
    if (assistant) {
      messages.push(assistant)
    }
  }
  return messages
}

/** 思考用时（秒），至少 1 秒 */
export const getThinkingSeconds = (startedAt: number, endedAt: number) =>
  Math.max(1, Math.round((endedAt - startedAt) / 1000))

/**
 * 把内部 messages 转成 OpenAI 兼容角色：只保留正文与内联图片，
 * 思考、服务端工具与文件块不进入请求；空消息与相邻同角色消息被去掉。
 */
export const toOpenAIMessages = (messages: MessageParam[]): OpenAIMessageParam[] => {
  const result: OpenAIMessageParam[] = []
  for (const message of messages) {
    if (message.role === 'latest_reminder') {
      continue
    }
    if (message.role === 'assistant') {
      const content = message.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n\n')
      if (!content.trim() || (result.length === 0 && message.role === 'assistant')) {
        continue
      }
      if (result.at(-1)?.role === message.role) {
        continue
      }
      result.push({ role: 'assistant', content })
      continue
    }
    const parts =
      typeof message.content === 'string'
        ? [{ type: 'text' as const, text: message.content }]
        : message.content.flatMap((block): (OpenAITextPart | OpenAIImagePart)[] => {
            if (block.type === 'text') {
              return [{ type: 'text', text: block.text }]
            }
            return isInlineImage(block)
              ? [
                  {
                    type: 'image_url',
                    image_url: {
                      url: `data:${block.source.media_type};base64,${block.source.data}`,
                    },
                  },
                ]
              : []
          })
    if (message.content === '' || parts.length === 0) {
      continue
    }
    if (result.at(-1)?.role === message.role) {
      continue
    }
    const hasImage = parts.some((part) => part.type === 'image_url')
    const content = hasImage
      ? parts
      : parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n\n')
    result.push({ role: 'user', content })
  }
  return result
}
