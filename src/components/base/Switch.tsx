/** 受控开关，外观按 aria-checked 切换。 */

import clsx from 'clsx'
import styles from './Switch.module.css'

export const Switch = ({
  checked,
  onChange,
  label,
  disabled,
  title,
  className,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  title?: string
  className?: string
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    title={title}
    disabled={disabled}
    className={clsx(styles.switch, className)}
    onClick={() => onChange(!checked)}
  >
    <span className={styles.thumb} />
  </button>
)
