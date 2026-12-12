import { useTranslate } from '../../i18n/index.js'
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import clsx from 'clsx'
import Prism from 'prismjs'
import {
  getHighlightLang,
  isHighlightLoaded,
  loadHighlight,
} from '../../services/markdown/highlight.js'
import {
  IconCheckOutline16,
  IconCopyOutline16,
  IconLockOpenOutline16,
  IconLockOutline16,
} from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { copyText } from '../../utils/clipboard.js'
import { CODE_BLOCK_PREVIEWS, type CodeBlockPreview } from './codeBlockPreviews.js'
import { HtmlTrustDialog } from './HtmlTrustDialog.js'
import { PreviewExpandButton } from './PreviewExpandButton.js'
import { PreviewRefreshButton } from './PreviewRefreshButton.js'
import { useHtmlCodeHash } from './useHtmlCodeHash.js'
import { useHtmlPreviewTrust } from './htmlPreviewTrust.js'
import { usePreviewExpanded } from './usePreviewExpanded.js'
import styles from './CodeBlock.module.css'

/** 代码块标题栏：左侧预览切换或语言名，右侧展开预览与复制 */
const CodeInfoRow = ({
  code,
  infostring,
  preview,
  showPreview,
  onTogglePreview,
  canTrust,
  trusted,
  onTrust,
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
  canTrust: boolean
  trusted: boolean
  onTrust: () => void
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
        {canTrust ? (
          <button
            type="button"
            className={clsx('md-preview-expand', styles.trustButton, trusted && styles.trusted)}
            aria-label={t(trusted ? 'htmlTrustRemove' : 'htmlTrustAdd')}
            aria-pressed={trusted}
            title={t(trusted ? 'htmlTrustRemove' : 'htmlTrustAdd')}
            onClick={onTrust}
          >
            {trusted ? <IconLockOpenOutline16 /> : <IconLockOutline16 />}
            <span>{t(trusted ? 'htmlTrustTrusted' : 'htmlTrustAction')}</span>
          </button>
        ) : null}
        {canRefresh && <PreviewRefreshButton onRefresh={onRefresh} />}
        {canExpand && <PreviewExpandButton expanded={expanded} onToggle={onToggleExpand} />}
        <button
          type="button"
          className={styles.button}
          aria-label={t(copied ? 'copied' : 'copy')}
          title={t(copied ? 'copied' : 'copy')}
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
  disablePreview = false,
}: {
  code: string
  infostring: string
  loading?: boolean
  closed?: boolean
  /** 过程区的代码块只按普通代码显示，不渲染预览。 */
  disablePreview?: boolean
}) {
  const previewLang = infostring.toLowerCase()
  const preview =
    !disablePreview && Object.hasOwn(CODE_BLOCK_PREVIEWS, previewLang)
      ? CODE_BLOCK_PREVIEWS[previewLang]
      : undefined
  const t = useTranslate()
  const trust = useHtmlPreviewTrust()
  const [showPreview, setShowPreview] = useState(true)
  const [trustOpen, setTrustOpen] = useState(false)
  const { expanded, toggle, collapse } = usePreviewExpanded()
  // 预览真正可展开后才显示标题栏入口；空内容、流式与构建失败由预览组件上报。
  const [previewReady, setPreviewReady] = useState(false)
  /** 预览组件挂载后登记的刷新方法，标题栏按钮据此重新加载预览。 */
  const previewRefresh = useRef<(() => void) | null>(null)
  const handleRefreshReady = useCallback((refresh: (() => void) | null) => {
    previewRefresh.current = refresh
  }, [])
  const trustable = preview?.trustable === true && trust !== null
  const trustCode = trustable && showPreview && closed && code.trim() ? code : null
  const { hash: trustHash, pending: trustPending } = useHtmlCodeHash(trustCode)
  const trusted = trustHash !== null && trust?.isTrusted(trustHash) === true
  const canTrust = previewReady && trustHash !== null && trust !== null
  // 哈希算完前先不挂预览，避免已信任的块先用不透明沙箱加载一遍再重挂。
  const waitingForTrust = trustable && showPreview && closed && code.trim() !== '' && trustPending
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
  const canExpand = Boolean(preview && showPreview && previewReady && !waitingForTrust)
  const canRefresh = Boolean(canExpand && preview?.refreshable)
  /** 未信任时先确认风险；已信任时直接撤销并回到隔离沙箱。 */
  const toggleTrust = () => {
    if (trustHash === null || !trust) {
      return
    }
    if (trusted) {
      trust.setTrusted(trustHash, false)
      return
    }
    setTrustOpen(true)
  }
  const confirmTrust = () => {
    if (trustHash !== null && trust) {
      trust.setTrusted(trustHash, true)
    }
    setTrustOpen(false)
  }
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
          canTrust={canTrust}
          trusted={trusted}
          onTrust={toggleTrust}
          canRefresh={canRefresh}
          onRefresh={() => previewRefresh.current?.()}
          canExpand={canExpand}
          expanded={expanded}
          onToggleExpand={toggle}
        />
      </div>
      {Preview && showPreview ? (
        waitingForTrust ? (
          <div className="md-html-preview">
            <div className="md-html-status" role="status">
              {t('htmlTrustChecking')}
            </div>
          </div>
        ) : (
          <Preview
            code={code}
            loading={loading}
            closed={closed}
            expanded={expanded}
            trusted={trusted}
            onToggleExpand={toggle}
            onReadyChange={setPreviewReady}
            onRefreshReady={handleRefreshReady}
          />
        )
      ) : (
        <pre dangerouslySetInnerHTML={{ __html: renderedHtml }}></pre>
      )}
      <HtmlTrustDialog
        open={trustOpen}
        onCancel={() => setTrustOpen(false)}
        onConfirm={confirmTrust}
      />
    </div>
  )
})
