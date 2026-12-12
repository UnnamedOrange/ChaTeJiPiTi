import { useTranslate } from '../../i18n/index.js'
import { memo, useEffect, useMemo, useRef } from 'react'
import { renderSvg } from '../../services/markdown/svg.js'
import { PreviewExpandButton } from './PreviewExpandButton.js'

/** 直接绘制 SVG；流式阶段保留上次有效图，回答结束后才显示渲染错误。 */
export const SvgDiagram = memo(function SvgDiagram({
  code,
  loading,
  expanded,
  onToggleExpand,
  onReadyChange,
}: {
  code: string
  loading: boolean
  expanded: boolean
  onToggleExpand: () => void
  onReadyChange: (ready: boolean) => void
}) {
  const t = useTranslate()
  const svg = useMemo(() => renderSvg(code), [code])
  // 流式片段的末行可能尚未构成完整标签，保留上一次绘制成功的图形。
  const resultRef = useRef({ svg: '', failedCode: null as string | null })
  if (svg) {
    resultRef.current = { svg, failedCode: null }
  } else if (!loading) {
    resultRef.current = { svg: '', failedCode: code }
  }
  const result = resultRef.current
  // 标题栏只在图形真正渲染出来时提供展开入口。
  const ready = Boolean(code.trim() && result.svg)
  useEffect(() => {
    onReadyChange(ready)
  }, [ready, onReadyChange])

  if (!ready) {
    return (
      <div className="md-svg-status" role="status">
        {!loading && !code.trim()
          ? t('svgEmpty')
          : !loading && result.failedCode === code
            ? t('svgRenderFail')
            : t('svgLoading')}
      </div>
    )
  }

  return (
    <div className={`md-svg-diagram md-preview-surface${expanded ? ' md-preview-expanded' : ''}`}>
      <div className="md-preview-action">
        <PreviewExpandButton expanded={expanded} onToggle={onToggleExpand} />
      </div>
      <div className="md-preview-content" dangerouslySetInnerHTML={{ __html: result.svg }} />
    </div>
  )
})
