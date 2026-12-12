import { create } from 'zustand'
import { CHANGELOG } from '../content/changelog.js'

/** 最新一条更新日志的日期；没有内容时不主动弹出。 */
const LATEST_DATE = CHANGELOG[0]?.date ?? null

/** 已读日期存 localStorage；首次打开没有记录时也主动弹出一次。 */
const STORAGE_KEY = 'chat-demo:changelog-date'

const readSeenDate = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

const writeSeenDate = (date: string) => {
  try {
    localStorage.setItem(STORAGE_KEY, date)
  } catch {
    // 存储不可用时只在本次会话内认为已读
  }
}

type ChangelogState = {
  open: boolean
  /** 最近一次打开更新日志时最新一条内容的日期 */
  seenDate: string | null
}

export const useChangelog = create<ChangelogState>(() => ({
  open: false,
  seenDate: readSeenDate(),
}))

/** 从设置打开与启动时主动弹出共用；一打开就算读过最新日期。 */
export const openChangelog = () => {
  if (LATEST_DATE) {
    writeSeenDate(LATEST_DATE)
  }
  useChangelog.setState({ open: true, seenDate: LATEST_DATE })
}

export const closeChangelog = () => useChangelog.setState({ open: false })

/** 内容文件出现了比上次打开时更新的日期才主动弹出；返回是否已弹出。 */
export const showChangelogIfUpdated = (): boolean => {
  const { open, seenDate } = useChangelog.getState()
  if (!LATEST_DATE || open || seenDate === LATEST_DATE) {
    return false
  }
  openChangelog()
  return true
}
