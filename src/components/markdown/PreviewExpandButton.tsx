import { useTranslate } from '../../i18n/index.js'
import { IconCollapseOutline16, IconExpandOutline16 } from '../base/icons.js'

/** 预览展开按钮：标题栏入口与展开后浮层的收起入口共用同一套按钮样式。 */
export const PreviewExpandButton = ({
  expanded,
  onToggle,
}: {
  expanded: boolean
  onToggle: () => void
}) => {
  const t = useTranslate()
  const label = t(expanded ? 'fullscreenExit' : 'fullscreenEnter')

  return (
    <button
      type="button"
      className="md-preview-expand"
      aria-label={label}
      aria-pressed={expanded}
      title={label}
      onClick={onToggle}
    >
      {expanded ? <IconCollapseOutline16 /> : <IconExpandOutline16 />}
      <span>{label}</span>
    </button>
  )
}
