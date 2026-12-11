import { request } from './client.js'
import { API_ORIGIN } from './config.js'

const FETCH_URL = `${API_ORIGIN}/v1/tools/fetch`

export type FetchedPage = {
  url: string
  content: string
}

/** DeepSeek 官方 Fetch API：返回网页 Markdown 内容，失败直接抛出。 */
export const fetchWeb = async (
  apiKey: string,
  url: string,
  signal?: AbortSignal
): Promise<FetchedPage> => {
  const response = await request(FETCH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url }),
    signal,
  })
  const payload: unknown = await response.json()
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('content' in payload) ||
    typeof payload.content !== 'string'
  ) {
    throw new Error('Invalid Fetch API response')
  }
  return { url, content: payload.content }
}
