const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

const toDate = (value: string | number | Date): Date | null => {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export const formatDate = (
  value: string | number | Date,
  separator: '/' | '-' = '-'
): string | null => {
  const date = toDate(value)
  if (!date) {
    return null
  }
  return [pad(date.getFullYear(), 4), pad(date.getMonth() + 1), pad(date.getDate())].join(separator)
}

export const monthKey = (value: string | number | Date): string | null => {
  const date = toDate(value)
  return date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}` : null
}

const TOKEN_COUNT_PATTERN = /^(\d+(?:\.\d+)?)\s*([kKmM])?$/

/**
 * 解析输出上限文本：支持 128K、1.5M 这类写法。
 * 返回 undefined 表示留空，返回 null 表示格式无法识别。
 */
export const parseTokenCount = (text: string): number | undefined | null => {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return undefined
  }
  const match = TOKEN_COUNT_PATTERN.exec(trimmed)
  if (!match) {
    return null
  }
  const suffix = match[2]?.toLowerCase()
  const scale = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1
  const value = Number(match[1]) * scale
  return Number.isFinite(value) ? Math.round(value) : null
}

/** 把令牌数写成最短的整数 K 或 M 形式，不能整除时保留原数字。 */
export const formatTokenCount = (value: number | undefined): string => {
  if (value === undefined) {
    return ''
  }
  if (!Number.isInteger(value) || value <= 0) {
    return String(value)
  }
  if (value % 1_000_000 === 0) {
    return `${value / 1_000_000}M`
  }
  if (value % 1_000 === 0) {
    return `${value / 1_000}K`
  }
  return String(value)
}

/** 会话默认标题：本地时区的 YYYY-MM-DD HH:mm:ss。 */
export const formatSessionTitle = (value: string | number | Date): string | null => {
  const date = toDate(value)
  if (!date) {
    return null
  }
  return [
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
  ].join(' ')
}
