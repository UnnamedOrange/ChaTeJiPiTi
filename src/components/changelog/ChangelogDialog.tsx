import type { ReactNode } from 'react'
import { CHANGELOG } from '../../content/changelog.js'
import { useTranslate } from '../../i18n/index.js'
import { closeChangelog, useChangelog } from '../../services/changelog.js'
import { useSettings } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './ChangelogDialog.module.css'

const formatReleaseDate = (date: string, locale: string): string =>
  new Date(`${date}T00:00:00`).toLocaleDateString(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

/** 更新日志只支持 `**重点**` 这一种行内格式，用于加粗冒号前的标题。 */
const renderChange = (text: string): ReactNode[] =>
  text
    .split('**')
    .map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part))

/**
 * 更新日志弹窗：按从新到旧列出内容文件中的全部日期。
 * 启动时出现新日期会主动弹出；设置里的入口用于随时重新查看。
 */
export const ChangelogDialog = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const open = useChangelog((state) => state.open)
  if (!open) {
    return null
  }
  return (
    <Modal
      title={t('changelogTitle')}
      closable
      className={styles.dialog}
      mainClassName={styles.dialogMain}
      onClose={closeChangelog}
      footer={
        <Button variant="primary" size="m" autoFocus onClick={closeChangelog}>
          {t('changelogClose')}
        </Button>
      }
    >
      {CHANGELOG.map((release) => (
        <section key={release.date} className={styles.release}>
          <time className={styles.date} dateTime={release.date}>
            {formatReleaseDate(release.date, locale)}
          </time>
          <ul className={styles.changes}>
            {release.changes.map((change) => (
              <li key={change.zh} className={styles.change}>
                {renderChange(locale === 'zh-CN' ? change.zh : change.en)}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Modal>
  )
}
