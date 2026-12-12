import { useTranslate } from '../../i18n/index.js'
import { IconRefreshOutline16 } from '../base/icons.js'

/** HTML 预览刷新按钮：标题栏与展开层共用，重新加载预览内容。 */
export const PreviewRefreshButton = ({ onRefresh }: { onRefresh: () => void }) => {
  const t = useTranslate()
  const label = t('previewRefresh')

  return (
    <button
      type="button"
      className="md-preview-expand"
      aria-label={label}
      title={label}
      onClick={onRefresh}
    >
      <IconRefreshOutline16 />
      <span>{label}</span>
    </button>
  )
}
