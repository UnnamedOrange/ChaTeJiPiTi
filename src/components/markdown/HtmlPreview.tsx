import { useTranslate } from '../../i18n/index.js'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from '../../app/theme.js'
import {
  HTML_PREVIEW_ALLOW,
  HTML_PREVIEW_MESSAGE_SOURCE,
  HTML_PREVIEW_SANDBOX,
  HTML_PREVIEW_TRUSTED_SANDBOX,
  renderHtml,
} from '../../services/markdown/html.js'
import { PreviewExpandButton } from './PreviewExpandButton.js'
import { PreviewRefreshButton } from './PreviewRefreshButton.js'

const MIN_HEIGHT = 160
const MAX_HEIGHT = 560
const INITIAL_HEIGHT = 360

/** 高度消息来自预览 iframe，先按可视范围收敛再取整，避免亚像素抖动。 */
const clampHeight = (height: number) =>
  Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)))

/** HTML 预览：围栏闭合后自动渲染，未闭合时保持等待，不执行半截代码。 */
export const HtmlPreview = memo(function HtmlPreview({
  code,
  loading,
  closed = false,
  expanded,
  trusted = false,
  onToggleExpand,
  onReadyChange,
  onRefreshReady,
}: {
  code: string
  loading: boolean
  closed?: boolean
  expanded: boolean
  trusted?: boolean
  onToggleExpand: () => void
  onReadyChange: (ready: boolean) => void
  onRefreshReady?: (refresh: (() => void) | null) => void
}) {
  const t = useTranslate()
  const dark = useTheme() === 'dark'
  const [height, setHeight] = useState(INITIAL_HEIGHT)
  const [reloadToken, setReloadToken] = useState(0)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const loadedDocRef = useRef<string | null>(null)
  /** 重新加载预览：先清掉加载标记，避免重挂后的首次加载被误判为页面自行导航而再次重挂。 */
  const refresh = useCallback(() => {
    loadedDocRef.current = null
    setReloadToken((token) => token + 1)
  }, [])
  useEffect(() => {
    onRefreshReady?.(refresh)
    return () => onRefreshReady?.(null)
  }, [onRefreshReady, refresh])
  // 切换 sandbox 必须重挂 iframe；先清掉加载标记，避免新文档首次加载被误判为页面自行导航。
  useLayoutEffect(() => {
    loadedDocRef.current = null
    setHeight(INITIAL_HEIGHT)
  }, [trusted])
  // 只有闭合的代码块才解析和挂载 iframe；流式阶段的新片段不会触发执行。
  const srcDoc = useMemo(() => (closed ? renderHtml(code, dark) : null), [closed, code, dark])
  const handleLoad = () => {
    if (loadedDocRef.current === srcDoc) {
      // 链接或脚本把 iframe 导航走时，重挂原始文档。
      loadedDocRef.current = null
      setReloadToken((token) => token + 1)
      return
    }
    loadedDocRef.current = srcDoc
  }

  useEffect(() => {
    if (!srcDoc) {
      return
    }
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) {
        return
      }
      const data: unknown = event.data
      if (typeof data !== 'object' || data === null) {
        return
      }
      const { source, type, height: nextHeight } = data as Record<string, unknown>
      if (source !== HTML_PREVIEW_MESSAGE_SOURCE) {
        return
      }
      if (type === 'escape') {
        if (expanded) {
          onToggleExpand()
        }
        return
      }
      if (type !== 'resize') {
        return
      }
      if (typeof nextHeight !== 'number' || !Number.isFinite(nextHeight)) {
        return
      }
      setHeight(clampHeight(nextHeight))
    }
    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
    }
  }, [expanded, onToggleExpand, srcDoc])

  // 文档重新生成或主题切换后回到初始高度，等待新文档上报实际内容高度。
  useEffect(() => {
    if (srcDoc) {
      setHeight(INITIAL_HEIGHT)
    }
  }, [reloadToken, srcDoc])

  useEffect(() => {
    if (!srcDoc) {
      loadedDocRef.current = null
    }
  }, [srcDoc])

  // 标题栏只在 iframe 真正渲染出来时提供展开入口。
  const ready = Boolean(code.trim() && closed && srcDoc)
  useEffect(() => {
    onReadyChange(ready)
  }, [ready, onReadyChange])

  if (!code.trim()) {
    return (
      <div className="md-html-preview">
        <div className="md-html-status" role="status">
          {closed || !loading ? t('htmlEmpty') : t('htmlLoading')}
        </div>
      </div>
    )
  }

  if (!closed) {
    return (
      <div className="md-html-preview">
        <div className="md-html-status" role="status">
          {loading ? t('htmlLoading') : t('htmlUnclosed')}
        </div>
      </div>
    )
  }

  if (!srcDoc) {
    return (
      <div className="md-html-preview">
        <div className="md-html-status" role="status">
          {t('htmlRenderFail')}
        </div>
      </div>
    )
  }

  return (
    <div className={`md-html-preview md-preview-surface${expanded ? ' md-preview-expanded' : ''}`}>
      <div className="md-preview-action">
        <PreviewRefreshButton onRefresh={refresh} />
        <PreviewExpandButton expanded={expanded} onToggle={onToggleExpand} />
      </div>
      <iframe
        key={`${trusted ? 'trusted' : 'untrusted'}-${reloadToken}`}
        ref={iframeRef}
        className="md-html-frame"
        sandbox={trusted ? HTML_PREVIEW_TRUSTED_SANDBOX : HTML_PREVIEW_SANDBOX}
        allow={HTML_PREVIEW_ALLOW}
        referrerPolicy="no-referrer"
        title={t('htmlFrameTitle')}
        srcDoc={srcDoc}
        onLoad={handleLoad}
        style={expanded ? undefined : { height }}
      />
    </div>
  )
})
