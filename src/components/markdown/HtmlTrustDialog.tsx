import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './HtmlTrustDialog.module.css'

/** 逐块信任 HTML 预览前的风险确认；确认后预览会以应用同源运行。 */
export const HtmlTrustDialog = ({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
}) => {
  const t = useTranslate()
  if (!open) {
    return null
  }
  return (
    <Modal
      title={t('htmlTrustTitle')}
      closable
      className={styles.dialog}
      onClose={onCancel}
      footer={
        <>
          <Button variant="outlined" size="m" onClick={onCancel}>
            {t('cancel')}
          </Button>
          <Button variant="danger" size="m" onClick={onConfirm}>
            {t('htmlTrustConfirm')}
          </Button>
        </>
      }
    >
      <p className={styles.body}>{t('htmlTrustDescription')}</p>
    </Modal>
  )
}
