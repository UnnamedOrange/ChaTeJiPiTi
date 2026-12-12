import clsx from 'clsx'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { ChatInput } from '../chatInput/ChatInput.js'
import { MobileHeader } from './MobileHeader.js'
import { ModelPicker } from './ModelPicker.js'
import { SystemPromptCard } from './SystemPromptCard.js'
import styles from './Welcome.module.css'

/** 新对话：问候语 + 系统提示词 + 输入框。桌面端居中；移动端输入框吸底 */
export const Welcome = ({ siderCollapsed }: { siderCollapsed: boolean }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  return (
    <div className={styles.container}>
      {isMobile ? (
        <MobileHeader />
      ) : (
        <div className={clsx(styles.topBar, siderCollapsed && styles.withCollapsedSider)}>
          <ModelPicker sessionId={null} />
        </div>
      )}
      <div className={styles.welcome}>
        <div className={styles.greeting}>{t('welcomeMessageChat250808')}</div>
        <SystemPromptCard />
        <ChatInput sessionId={null} />
        {isMobile ? <div className={styles.caveat}>{t('contentCaveat')}</div> : null}
      </div>
    </div>
  )
}
