import type { TranslationMessage } from '../../i18n/index.js'
import type { ApiErrorKind } from '../api/client.js'
import type { ThinkingEffort, ModelSelection } from '../providers.js'
import type {
  MessageUsage,
  ServerToolBlock,
  StopDetails,
  StopReason,
  TextCitation,
} from '../api/types.js'

/**
 * 消息附件。id 是本地标识（IndexedDB files 表的主键，原件按它存储，所有引用同一 id 的消息共用一份），
 * 导入的附件沿用导出产物里的文件 ID；本地没有原件的附件只展示文件名，不进入请求。
 * serverId 是 Files API 返回的 file_id，导入的数据或尚未上传成功的文件为 null；支持 Files API 的模型发送前补传，
 * 其他模型不经过 Files API，直接读取本地原件转成 base64。
 */
export type FileAttachment = {
  id: string
  serverId: string | null
  /** serverId 属于哪个供应商；切换供应商后旧 ID 不复用。 */
  serverProviderId?: string | null
  /** 当前 serverId 对应的上传图片已确认符合长边限制。旧记录缺少此字段。 */
  imageSizeChecked?: boolean
  name: string
  size: number
  /** 附件类别；导入时沿用归档的 is_image，不由 MIME 识别结果决定。 */
  isImage: boolean
  /** 具体 MIME；导入时没有原件或无法识别的为空字符串，不影响图片身份。 */
  mimeType: string
}

/** 本地消息的分支关系；字段缺省时按线性消息列表处理。 */
type MessageBranch = {
  parentId?: string | null
  /** 当前选中的下一条消息；切换版本时保留每条分支原有的选择。 */
  selectedChildId?: string
}

export type UserMessage = MessageBranch & {
  id: string
  role: 'user'
  content: string
  files: FileAttachment[]
  createdAt: number
}

/** 思考块：thinking_delta 累积，签名随 signature_delta 到达；历史轮次的思考服务端会丢弃，不回传 */
export type ThinkingPart = {
  type: 'thinking'
  thinking: string
  signature?: string
  /** content_block_start 的时间；没有事件时间的历史块缺省 */
  startedAt?: number
  /** content_block_stop（或回复结束）的时间 */
  endedAt?: number
  /** 仅有耗时、没有事件时间时保存秒数。 */
  elapsedSeconds?: number
}

/** 文本块：text_delta 累积，citations_delta 追加引用 */
export type TextPart = {
  type: 'text'
  text: string
  citations?: TextCitation[]
  /** 服务端提示文案，仅用于展示，不作为模型回答参与上下文或续写。 */
  isTemplate?: boolean
}

/** 服务端工具调用与结果块按协议原样保存；历史请求只回传 read_link 调用与结果 */
export type ReplyBlock = ThinkingPart | TextPart | ServerToolBlock

/**
 * pending：已发出请求，还没收到事件；streaming：正在接收；
 * done：收到 message_stop；stopped：用户停止或页面关闭；error：请求或流出错
 */
export type ReplyStatus = 'pending' | 'streaming' | 'done' | 'stopped' | 'error'

/** 单价，单位：元 / 百万 token。 */
export type CostRates = {
  cacheHit: number
  cacheMiss: number
  cacheWrite: number
  output: number
}

/**
 * 一次模型请求的费用快照，随回复保存在本机，不进入历史导出。
 * 金额在请求结束时按当时的公开单价算好，后续调价或重开页面都不改变历史记录。
 */
export type MessageCost = {
  /** 服务端 message_start 的消息 ID，用于避免同一请求重复记账。 */
  requestId: string
  /** 请求发出时间，用于展示与峰谷价判定。 */
  at: number
  /** 本次请求从发出到流结束的总时长，毫秒；包含首 token 等待，旧记录缺省。 */
  durationMs?: number
  /** 首 token 之后到流结束的解码时长，毫秒；吞吐量优先使用它，旧记录缺省。 */
  generationMs?: number
  /** 人民币金额。 */
  amount: number
  /** 当前只按人民币计价。 */
  currency: 'CNY'
  /** 是否按峰时价格计算。 */
  peak: boolean
  /** 实际使用的单价快照，元 / 百万 token。 */
  rates: CostRates
  /** 本次请求的用量。 */
  usage: MessageUsage
  /** 与首条用户消息并行发出的自动标题请求；单独计费，不参与本轮总吞吐量。 */
  title?: boolean
}

/**
/**
 * 客户端直接调用搜索或抓取 API 的费用快照，按成功请求次数计费。
 * 与模型请求费用一起随会话保存在本机，不进入历史导出。
 */
export type ToolCost = {
  requestId: string
  at: number
  /** search：网页搜索；fetch：网页抓取。 */
  kind: 'search' | 'fetch'
  amount: number
  currency: 'CNY'
  quantity: number
  unit: 'request'
}

/**
 * 一次语音请求的费用快照；语音合成按计费字符，语音识别按音频秒数。
 * 与模型请求费用一起随会话保存在本机，不进入历史导出。
 */
export type SpeechCost = {
  requestId: string
  at: number
  /** tts：语音输出；asr：语音输入。 */
  kind: 'tts' | 'asr'
  amount: number
  currency: 'CNY'
  /** 实际计费量：tts 为字符数，asr 为秒数。 */
  quantity: number
  unit: 'character' | 'second'
}

export type AssistantMessage = MessageBranch & {
  id: string
  role: 'assistant'
  createdAt: number
  /** 未记录模型时为 null，续写使用当前选择。 */
  model: string | null
  /** 请求使用的供应商；旧记录缺省时按当前选择处理。 */
  providerId?: string | null
  /** 请求时是否开启深度思考 */
  thinking?: boolean
  /** 请求时选择的思考强度；旧记录缺省时按 thinking 推断。 */
  thinkingEffort?: ThinkingEffort
  /** 请求时是否声明联网搜索；关闭时仍声明阅读链接（若模型支持） */
  search?: boolean
  /** 本轮请求的系统信息快照；各回答版本独立保存，续写沿用。历史消息中缺省的快照保持为空。 */
  latestReminder?: string
  /** 是否允许作为续写前缀；仍需满足回复状态与内容限制。 */
  prefix: boolean
  /** 本机信任的 HTML 内容哈希；只存本地会话，不进入历史导入导出。 */
  trustedHtml?: string[]
  status: ReplyStatus
  /** 可识别的内容块按接收顺序排列；续写产生的块追加在已有块之后 */
  blocks: ReplyBlock[]
  stopReason?: StopReason
  stopDetails?: StopDetails
  /** 最近一次请求的用量，续写后更新 */
  usage?: MessageUsage
  /** 每次请求的费用快照；随会话保存在本机，不进入历史导出。续写时追加，旧记录可能没有。 */
  costs?: MessageCost[]
  /** 客户端搜索、抓取请求的费用快照；旧记录可能没有。 */
  toolCosts?: ToolCost[]
  /** 语音输入、语音输出的费用快照；同样随会话保存在本机，不进入历史导出。 */
  speechCosts?: SpeechCost[]
  error?: {
    /** upload：发送前补传附件失败，请求没有发出 */
    kind: ApiErrorKind | 'upload'
    message: string
    status?: number
    localMessage?: TranslationMessage
    /** 仅 upload：重新上传是否可能成功（网络、限流、服务端繁忙）；过大、格式不支持为 false */
    retryable?: boolean
  }
}

export type Message = UserMessage | AssistantMessage

/** 会话上次选择的模型与开关；切换会话时恢复。 */
export type SessionSettings = {
  thinking: boolean
  /** 会话当前思考强度；旧记录缺省时按 thinking 推断。 */
  thinkingEffort?: ThinkingEffort
  search: boolean
  /** 旧版本随会话保存的模型；现在只作为迁移兜底，实际记录在本机 sessionModels。 */
  selection?: ModelSelection
  /** 新对话创建时的系统提示词快照；没有快照时使用默认提示词。 */
  systemPrompt?: string
}

export type Session = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  /** 包含所有分支的消息，按创建顺序存储。 */
  messages: Message[]
  /** undefined 表示线性消息列表；null 表示空会话。 */
  rootMessageId?: string | null
  /** 本会话上次选择的模型与开关；旧会话没有记录时按最后一条回答推断。 */
  settings?: SessionSettings
}

/** 会话列表元数据；消息只在打开会话时加载。 */
export type SessionSummary = Pick<Session, 'id' | 'title' | 'createdAt' | 'updatedAt'>

/** 显式提取字段，避免将完整会话的消息带进列表。 */
export const toSessionSummary = (session: SessionSummary): SessionSummary => ({
  id: session.id,
  title: session.title,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
})
