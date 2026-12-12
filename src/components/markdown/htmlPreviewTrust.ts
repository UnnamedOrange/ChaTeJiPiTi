import { createContext, useContext } from 'react'

/** 当前回答里逐块信任 HTML 预览所需的读写接口；没有 Provider 时不提供信任入口。 */
export type HtmlPreviewTrust = {
  isTrusted: (hash: string) => boolean
  setTrusted: (hash: string, trusted: boolean) => void
}

export const HtmlPreviewTrustContext = createContext<HtmlPreviewTrust | null>(null)

export const useHtmlPreviewTrust = () => useContext(HtmlPreviewTrustContext)
