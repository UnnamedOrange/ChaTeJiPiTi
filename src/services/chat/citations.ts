import type { TextCitation } from '../api/types.js'
import type { AssistantMessage } from './types.js'

type Source = { url: string; title: string | null }

/** 来源按搜索结果顺序编号，与原生来源角标的编号一致。 */
const searchSources = (blocks: AssistantMessage['blocks']): Source[] => {
  const sources: Source[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.type === 'web_search_tool_result') {
      for (const item of block.content) {
        if (item.type === 'web_search_result' && !seen.has(item.url)) {
          seen.add(item.url)
          sources.push({ url: item.url, title: item.title || null })
        }
      }
    } else if (
      block.type === 'web_fetch_tool_result' &&
      block.content.type === 'web_fetch_result' &&
      !seen.has(block.content.url)
    ) {
      seen.add(block.content.url)
      sources.push({ url: block.content.url, title: block.content.content.title })
    }
  }
  return sources
}

const LINK =
  /\[([^\]]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>()]+)|\[(?:citation:)?(\d+)\]/g

/**
 * 把第三方模型输出转换为原生 TextCitation：
 * 支持 Markdown 链接、裸 URL、来源编号和来源标题，统一去掉链接语法；
 * 来源只匹配本轮搜索结果，非搜索来源的普通链接原样保留。
 */
export const withSearchCitations = (reply: AssistantMessage): AssistantMessage => {
  const sources = searchSources(reply.blocks)
  if (sources.length === 0) {
    return reply
  }
  const byUrl = new Map(sources.map((source) => [source.url, source]))
  const byTitle = new Map(
    sources.flatMap((source) =>
      source.title && source.title.trim().length > 0 ? [[source.title.trim(), source] as const] : []
    )
  )
  let changed = false
  const blocks = reply.blocks.map((block) => {
    if (block.type !== 'text') {
      return block
    }
    const citations: TextCitation[] = []
    const seen = new Set<string>()
    const add = (source: Source, offset: number) => {
      if (seen.has(source.url)) {
        return
      }
      seen.add(source.url)
      citations.push({
        type: 'web_search_result_location',
        url: source.url,
        title: source.title,
        cited_text: block.text.slice(0, offset).trim(),
        encrypted_index: '',
      })
    }
    const text = block.text
      .replace(
        LINK,
        (
          match,
          label: string | undefined,
          link: string | undefined,
          bare: string | undefined,
          index: string | undefined,
          offset: number
        ) => {
          const trailing = bare?.match(/[.,;:!?，。；：！？、]+$/u)?.[0] ?? ''
          const url = link?.trim() ?? bare?.slice(0, bare.length - trailing.length).trim()
          const source = index ? sources[Number(index) - 1] : url ? byUrl.get(url) : undefined
          if (!source) {
            return match
          }
          add(source, offset)
          return index ? '' : `${label ?? source.title ?? ''}${trailing}`
        }
      )
    for (const [title, source] of byTitle) {
      if (title.length >= 6 && text.includes(title)) {
        add(source, text.indexOf(title))
      }
    }
    if (text === block.text && citations.length === 0) {
      return block
    }
    changed = true
    return { ...block, text, citations }
  })
  return changed ? { ...reply, blocks } : reply
}
