import { useTranslate } from '../../i18n/index.js'
import { ensureDeepSeekApiKey } from '../settings/settingsDialogState.js'
import { useSettings } from '../../services/settings.js'
import {
  describeReadAloudError,
  toggleReadAloud,
  useReadAloud,
} from '../../services/speech/readAloud.js'
import { IconPlayMediaOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ReadingBars } from './ReadingBars.js'

/** 朗读按钮：未朗读时点击开始，加载中或朗读中点击停止；正文原样提交，由服务端过滤 markdown */
export const ReadAloudButton = ({
  sessionId,
  messageId,
  text,
}: {
  sessionId: string
  messageId: string
  text: string
}) => {
  const t = useTranslate()
  const hasDeepSeekKey = useSettings((state) =>
    Boolean(state.providers.find((provider) => provider.id === 'deepseek')?.apiKey)
  )
  const status = useReadAloud((state) => (state.messageId === messageId ? state.status : 'idle'))
  return (
    <IconButton
      icon={status === 'idle' ? <IconPlayMediaOutline16 /> : <ReadingBars mode={status} />}
      tooltip={
        status === 'idle'
          ? t(hasDeepSeekKey ? 'ttsPlay' : 'ttsRequiresDeepSeekKey')
          : t('ttsStop')
      }
      tooltipPlacement="bottom"
      onClick={() => {
        if (!ensureDeepSeekApiKey()) {
          return
        }
        toggleReadAloud(sessionId, messageId, text, (error) =>
          showToast(describeReadAloudError(error))
        )
      }}
    />
  )
}
