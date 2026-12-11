import { create } from 'zustand'
import { formatDate } from '../utils/format.js'
import { createId } from '../utils/id.js'

/** 默认系统提示词，作为未选择自定义模板时的兜底，且不可删除。 */
export const DEFAULT_SYSTEM_PROMPT =
  '该助手为DeepSeek，由深度求索公司创造，运行在名为“喳忑激譬醍”（英文“ChaTeJiPiTi”）的前端网页中。'

export const DEFAULT_SYSTEM_PROMPT_ID = 'default'

/** 用户创建的系统提示词模板；默认项不写入列表。 */
export type SystemPromptTemplate = {
  id: string
  name: string
  content: string
}

type SystemPromptsState = {
  prompts: SystemPromptTemplate[]
  selectedId: string
}

/** 导入文件中的全部自定义模板与选中项；导入采用全量覆盖，与历史导入一致。 */
export type SystemPromptsBackup = {
  prompts: SystemPromptTemplate[]
  selectedId: string
}

const STORAGE_KEY = 'chat-demo:system-prompts'
const STORAGE_VERSION = 1
const BACKUP_FORMAT = 'chat-demo-system-prompts'
const BACKUP_VERSION = 1

const normalizeTemplate = (value: unknown): SystemPromptTemplate | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string' || typeof record.content !== 'string') {
    return null
  }
  const name = record.name.trim()
  const content = record.content.trim()
  if (!name || !content) {
    return null
  }
  const id = typeof record.id === 'string' && record.id ? record.id : createId()
  return { id, name, content }
}

/**
 * 规范化模板列表。读取本地数据时跳过损坏项；导入文件时严格校验，
 * 任何一项损坏都会拒绝整次导入，避免覆盖后只留下半份数据。
 */
const normalizeTemplates = (values: unknown[], strict: boolean): SystemPromptTemplate[] => {
  const ids = new Set<string>([DEFAULT_SYSTEM_PROMPT_ID])
  const prompts: SystemPromptTemplate[] = []
  for (const value of values) {
    const template = normalizeTemplate(value)
    if (!template) {
      if (strict) {
        throw new SystemPromptBackupError()
      }
      continue
    }
    if (ids.has(template.id)) {
      if (strict) {
        throw new SystemPromptBackupError()
      }
      template.id = createId()
    }
    ids.add(template.id)
    prompts.push(template)
  }
  return prompts
}

const readState = (): SystemPromptsState => {
  const empty: SystemPromptsState = {
    prompts: [],
    selectedId: DEFAULT_SYSTEM_PROMPT_ID,
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return empty
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return empty
    }
    const record = parsed as Record<string, unknown>
    if (record.version !== STORAGE_VERSION || !Array.isArray(record.prompts)) {
      return empty
    }
    const prompts = normalizeTemplates(record.prompts, false)
    const selectedId =
      typeof record.selectedId === 'string' &&
      (record.selectedId === DEFAULT_SYSTEM_PROMPT_ID ||
        prompts.some((prompt) => prompt.id === record.selectedId))
        ? record.selectedId
        : DEFAULT_SYSTEM_PROMPT_ID
    return { prompts, selectedId }
  } catch {
    return empty
  }
}

const persist = (state: SystemPromptsState) => {
  useSystemPrompts.setState(state)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, ...state }))
  } catch {
    // 存储不可用时保留当前页面内的修改，与设置项的降级方式一致。
  }
}

export const useSystemPrompts = create<SystemPromptsState>(readState)

/** 新对话创建时取一次内容快照，之后模板的变化不影响已经开始的对话。 */
export const getSelectedSystemPromptContent = (): string => {
  const { prompts, selectedId } = useSystemPrompts.getState()
  return prompts.find((prompt) => prompt.id === selectedId)?.content ?? DEFAULT_SYSTEM_PROMPT
}

/** 生成不与现有模板重名的名称，用于新建。 */
export const uniqueSystemPromptName = (base: string): string => {
  const names = new Set(useSystemPrompts.getState().prompts.map((prompt) => prompt.name))
  if (!names.has(base)) {
    return base
  }
  let index = 2
  while (names.has(`${base} ${index}`)) {
    index += 1
  }
  return `${base} ${index}`
}

export const selectSystemPrompt = (id: string) => {
  const state = useSystemPrompts.getState()
  if (id !== DEFAULT_SYSTEM_PROMPT_ID && !state.prompts.some((prompt) => prompt.id === id)) {
    return
  }
  if (state.selectedId !== id) {
    persist({ ...state, selectedId: id })
  }
}

export const createSystemPrompt = (name: string, content: string): SystemPromptTemplate => {
  const prompt: SystemPromptTemplate = {
    id: createId(),
    name: name.trim(),
    content: content.trim(),
  }
  const state = useSystemPrompts.getState()
  persist({ prompts: [prompt, ...state.prompts], selectedId: prompt.id })
  return prompt
}

export const updateSystemPrompt = (id: string, name: string, content: string): boolean => {
  const state = useSystemPrompts.getState()
  if (!state.prompts.some((prompt) => prompt.id === id)) {
    return false
  }
  persist({
    prompts: state.prompts.map((prompt) =>
      prompt.id === id ? { ...prompt, name: name.trim(), content: content.trim() } : prompt
    ),
    selectedId: state.selectedId,
  })
  return true
}

export const deleteSystemPrompt = (id: string) => {
  if (id === DEFAULT_SYSTEM_PROMPT_ID) {
    return
  }
  const state = useSystemPrompts.getState()
  if (!state.prompts.some((prompt) => prompt.id === id)) {
    return
  }
  persist({
    prompts: state.prompts.filter((prompt) => prompt.id !== id),
    selectedId: state.selectedId === id ? DEFAULT_SYSTEM_PROMPT_ID : state.selectedId,
  })
}

class SystemPromptBackupError extends Error {}

/** 导出全部自定义模板与选中项；默认提示词由应用提供，不写入备份。 */
export const createSystemPromptsBackup = (): { name: string; blob: Blob } | null => {
  const { prompts, selectedId } = useSystemPrompts.getState()
  if (prompts.length === 0) {
    return null
  }
  const date = formatDate(new Date()) ?? 'export'
  return {
    name: `chat-demo-system-prompts-${date}.json`,
    blob: new Blob(
      [
        JSON.stringify(
          {
            format: BACKUP_FORMAT,
            version: BACKUP_VERSION,
            exportedAt: new Date().toISOString(),
            selectedId,
            prompts,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    ),
  }
}

/** 严格解析导入文件；格式、版本或任一模板无效时整体失败。 */
export const parseSystemPromptsBackup = (text: string): SystemPromptsBackup => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new SystemPromptBackupError()
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new SystemPromptBackupError()
  }
  const record = parsed as Record<string, unknown>
  if (
    record.format !== BACKUP_FORMAT ||
    record.version !== BACKUP_VERSION ||
    !Array.isArray(record.prompts)
  ) {
    throw new SystemPromptBackupError()
  }
  const prompts = normalizeTemplates(record.prompts, true)
  const selectedId =
    typeof record.selectedId === 'string' &&
    (record.selectedId === DEFAULT_SYSTEM_PROMPT_ID ||
      prompts.some((prompt) => prompt.id === record.selectedId))
      ? record.selectedId
      : DEFAULT_SYSTEM_PROMPT_ID
  return { prompts, selectedId }
}

/** 全量替换自定义模板；默认提示词始终保留。 */
export const replaceSystemPrompts = (backup: SystemPromptsBackup) => {
  persist({ prompts: backup.prompts, selectedId: backup.selectedId })
}
