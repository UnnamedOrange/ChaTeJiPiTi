import { useEffect, useState } from 'react'
import { sha256Hex } from '../../utils/sha256.js'

const SUPPORTS_HASH = Boolean(globalThis.crypto?.subtle)

/** 计算 HTML 内容哈希；内容变化时旧结果立即失效。 */
export const useHtmlCodeHash = (code: string | null) => {
  const [result, setResult] = useState<{ code: string; hash: string | null } | null>(null)
  useEffect(() => {
    if (code === null || !SUPPORTS_HASH) {
      setResult(null)
      return
    }
    let cancelled = false
    void sha256Hex(code)
      .then((hash) => {
        if (!cancelled) {
          setResult({ code, hash })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResult({ code, hash: null })
        }
      })
    return () => {
      cancelled = true
    }
  }, [code])
  const current = result?.code === code ? result : null
  return {
    hash: current?.hash ?? null,
    /** 当前内容的哈希仍在计算；调用方据此延迟挂载预览，避免先用错误信任状态加载。 */
    pending: code !== null && SUPPORTS_HASH && current === null,
  }
}
