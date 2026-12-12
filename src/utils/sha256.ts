const encoder = new TextEncoder()

/** 计算内容哈希；环境不支持 Web Crypto 时返回 null，调用方据此不提供信任入口。 */
export const sha256Hex = async (text: string): Promise<string | null> => {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    return null
  }
  const digest = await subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
