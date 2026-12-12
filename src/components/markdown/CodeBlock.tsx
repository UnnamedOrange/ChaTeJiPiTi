import { useTranslate } from '../../i18n/index.js'
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import { IconCheckOutline16, IconCopyOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { CODE_BLOCK_PREVIEWS, type CodeBlockPreview } from './codeBlockPreviews.js'
import { PreviewExpandButton } from './PreviewExpandButton.js'
import { PreviewRefreshButton } from './PreviewRefreshButton.js'
import { usePreviewExpanded } from './usePreviewExpanded.js'
import styles from './CodeBlock.module.css'

/** 代码块标题栏：左侧预览切换或语言名，右侧展开预览与复制 */
const CodeInfoRow = ({
  code,
  infostring,
  preview,
  showPreview,
  onTogglePreview,
  canRefresh,
  onRefresh,
  canExpand,
  expanded,
  onToggleExpand,
}: {
  code: string
  infostring: string
  preview?: CodeBlockPreview
  showPreview: boolean
  onTogglePreview: () => void
  canRefresh: boolean
  onRefresh: () => void
  canExpand: boolean
  expanded: boolean
  onToggleExpand: () => void
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  return (
    <div className={styles.container}>
      {preview ? (
        <div className="md-code-block-switch" aria-label={t(preview.switchLabel)}>
          <button
            type="button"
            className={styles.button}
            aria-pressed={showPreview}
            onClick={() => !showPreview && onTogglePreview()}
          >
            {t(preview.previewLabel)}
          </button>
          <button
            type="button"
            className={styles.button}
            aria-pressed={!showPreview}
            onClick={() => showPreview && onTogglePreview()}
          >
            {t(preview.codeLabel)}
          </button>
        </div>
      ) : (
        <span className={styles.name}>{infostring}</span>
      )}
      <div className={styles.actions}>
        {canRefresh && <PreviewRefreshButton onRefresh={onRefresh} />}
        {canExpand && <PreviewExpandButton expanded={expanded} onToggle={onToggleExpand} />}
        <button
          type="button"
          className={styles.button}
          onClick={async () => {
            let copied: boolean
            if (preview && showPreview && preview.copy) {
              copied = await preview.copy(code)
            } else {
              copied = await copyText(code)
            }
            if (!copied) {
              showToast({ key: 'copyFailed' })
              return
            }
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
        >
          {copied ? <IconCheckOutline16 /> : <IconCopyOutline16 />}
          <span>{t(copied ? 'copied' : 'copy')}</span>
        </button>
      </div>
    </div>
  )
}

/** 代码块：语言包按需加载；登记了预览的语言可在预览与代码间切换，其余按纯文本显示 */
export const CodeBlock = memo(function CodeBlock({
  code,
  infostring,
  loading = false,
  closed = false,
}: {
  code: string
  infostring: string
  loading?: boolean
  closed?: boolean
}) {
  const previewLang = infostring.toLowerCase()
  const preview = Object.hasOwn(CODE_BLOCK_PREVIEWS, previewLang)
    ? CODE_BLOCK_PREVIEWS[previewLang]
    : undefined
  const [showPreview, setShowPreview] = useState(true)
  const { expanded, toggle, collapse } = usePreviewExpanded()
  // 预览真正可展开后才显示标题栏入口；空内容、流式与构建失败由预览组件上报。
  const [previewReady, setPreviewReady] = useState(false)
  /** 预览组件挂载后登记的刷新方法，标题栏按钮据此重新加载预览。 */
  const previewRefresh = useRef<(() => void) | null>(null)
  const handleRefreshReady = useCallback((refresh: (() => void) | null) => {
    previewRefresh.current = refresh
  }, [])
  // 语言包注册在全局 Prism 上，每次渲染直接判断；加载完成后触发一次重渲染
  const rerender = useReducer((n: number) => n + 1, 0)[1]
  const lang = getHighlightLang(infostring)
  const loaded = lang !== null && isHighlightLoaded(lang)
  useEffect(() => {
    if (lang === null || loaded) {
      return
    }
    let unmounted = false
    loadHighlight(lang).then(() => {
      if (!unmounted) {
        rerender()
      }
    })
    return () => {
      unmounted = true
    }
  }, [lang, loaded, rerender])
  const renderedHtml = useMemo(() => {
    const name = lang !== null && loaded ? lang : 'plaintext'
    return Prism.highlight(code, Prism.languages[name], name)
  }, [code, lang, loaded])
  const canExpand = Boolean(preview && showPreview && previewReady)
  const canRefresh = Boolean(canExpand && preview?.refreshable)
  useEffect(() => {
    // 预览在展开期间变为不可用（例如内容被替换或渲染失败）时自动收起。
    if (expanded && !canExpand) {
      collapse()
    }
  }, [canExpand, collapse, expanded])
  const Preview = preview?.component
  return (
    <div className="md-code-block">
      <div className="md-code-block-banner">
        <CodeInfoRow
          code={code}
          infostring={infostring}
          preview={preview}
          showPreview={showPreview}
          onTogglePreview={() => {
            if (showPreview) {
              // 切到代码页签时收起，避免切回预览时意外再次展开。
              collapse()
            }
            setPreviewReady(false)
            setShowPreview((show) => !show)
          }}
          canRefresh={canRefresh}
          onRefresh={() => previewRefresh.current?.()}
          canExpand={canExpand}
          expanded={expanded}
          onToggleExpand={toggle}
        />
      </div>
      {Preview && showPreview ? (
        <Preview
          code={code}
          loading={loading}
          closed={closed}
          expanded={expanded}
          onToggleExpand={toggle}
          onReadyChange={setPreviewReady}
          onRefreshReady={handleRefreshReady}
        />
      ) : (
        <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
      )}
    </div>
  )
})
