import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  normalizeThinkingEffort,
  providerSelectable,
  thinkingLevelsOf,
  type ProviderModel,
  type ThinkingEffort,
  type ThinkingLevel,
} from '../../services/providers.js'
import {
  selectSessionModel,
  selectSessionThinking,
  regenerateReply,
} from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { IconChevronRightOutline14, IconRefreshOutline16 } from '../base/icons.js'
import styles from './RetryMenu.module.css'

type Choice = {
  providerId: string
  providerName: string
  model: ProviderModel
}

const THINKING_LEVEL_LABELS: Readonly<Record<ThinkingLevel, TranslationKey>> = {
  minimal: 'thinkingEffortMinimal',
  low: 'thinkingEffortLow',
  medium: 'thinkingEffortMedium',
  high: 'thinkingEffortHigh',
  xhigh: 'thinkingEffortXhigh',
  max: 'thinkingEffortMax',
}

/**
 * 重试菜单：按供应商列出全部模型，当前模型以浅蓝底标出；带思考能力的模型可进入
 * 二级菜单选择思考强度。目录声明支持对话中切换强度的模型，二级菜单整体浅蓝。
 */
export const RetryMenu = ({
  sessionId,
  message,
  disabled,
}: {
  sessionId: string
  message: AssistantMessage
  disabled: boolean
}) => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const selection = useSettings((state) => state.selection)
  const thinkingEffort = useSettings((state) => state.thinkingEffort)
  const [open, setOpen] = useState(false)
  const [effortTarget, setEffortTarget] = useState<Choice | null>(null)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    {
      side: 'top',
      align: 'start',
      offset: 6,
      maxHeight: 360,
      measureKey: open
        ? effortTarget === null
          ? 'models'
          : `${effortTarget.providerId}:${effortTarget.model.id}`
        : null,
    }
  )
  const close = () => {
    setOpen(false)
    setEffortTarget(null)
  }
  useDismiss(open, [anchorRef, floatingRef], close)

  const choices = useMemo<Choice[]>(
    () =>
      providers
        .filter((provider) => provider.models.length > 0 && providerSelectable(provider))
        .flatMap((provider) =>
          provider.models.map((model) => ({
            providerId: provider.id,
            providerName: provider.name,
            model,
          }))
        ),
    [providers]
  )

  const same = useMemo(
    () =>
      choices.find(
        (choice) =>
          choice.model.id === message.model &&
          (message.providerId == null || choice.providerId === message.providerId)
      ) ??
      choices.find(
        (choice) =>
          choice.providerId === selection.providerId && choice.model.id === selection.modelId
      ),
    [choices, message.model, message.providerId, selection.modelId, selection.providerId]
  )

  const groups = useMemo(() => {
    const byProvider = new Map<string, { name: string; items: Choice[] }>()
    for (const choice of choices) {
      const group = byProvider.get(choice.providerId)
      if (group) {
        group.items.push(choice)
      } else {
        byProvider.set(choice.providerId, { name: choice.providerName, items: [choice] })
      }
    }
    return [...byProvider.entries()]
  }, [choices])

  const retry = (choice: Choice, effort?: ThinkingEffort) => {
    close()
    stopReadAloud()
    if (effort !== undefined) {
      selectSessionThinking(sessionId, effort)
    }
    selectSessionModel(sessionId, {
      providerId: choice.providerId,
      modelId: choice.model.id,
    })
    regenerateReply(sessionId, message.id)
  }

  const effortOptions: { value: ThinkingEffort; label: TranslationKey }[] =
    effortTarget === null
      ? []
      : [
          { value: 'off', label: 'thinkingEffortOff' },
          { value: 'default', label: 'thinkingEffortDefault' },
          ...thinkingLevelsOf(effortTarget.model).map((level) => ({
            value: level,
            label: THINKING_LEVEL_LABELS[level],
          })),
        ]
  const activeEffort =
    effortTarget === null ? null : normalizeThinkingEffort(effortTarget.model, thinkingEffort)
  const allEffortsSelectable = effortTarget?.model.midConvoEffort === true

  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        <IconButton
          icon={<IconRefreshOutline16 />}
          tooltip={t('regenerate')}
          tooltipPlacement="bottom"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
        />
      </span>
      {open ? (
        <div
          ref={floatingRef}
          className={clsx(styles.menu, allEffortsSelectable && styles.menuAllEfforts)}
          style={position ?? undefined}
          role="menu"
          aria-label={t('regenerate')}
        >
          {effortTarget === null ? (
            <div className={clsx(styles.list, 'scrollable')}>
              {groups.length === 0 ? (
                <div className={styles.empty}>{t('retryNoOtherModel')}</div>
              ) : (
                groups.map(([providerId, group]) => (
                  <div key={providerId} className={styles.group}>
                    <div className={styles.groupLabel}>{group.name}</div>
                    {group.items.map((choice) => {
                      const current =
                        same !== undefined &&
                        choice.providerId === same.providerId &&
                        choice.model.id === same.model.id
                      const hasEffortLevels = thinkingLevelsOf(choice.model).length > 0
                      return (
                        <button
                          key={`${choice.providerId}:${choice.model.id}`}
                          type="button"
                          role="menuitem"
                          aria-current={current ? 'true' : undefined}
                          aria-haspopup={hasEffortLevels ? 'menu' : undefined}
                          className={clsx(styles.option, current && styles.optionCurrent)}
                          onClick={() =>
                            hasEffortLevels ? setEffortTarget(choice) : retry(choice)
                          }
                        >
                          <span className={styles.modelName}>{choice.model.name}</span>
                          {hasEffortLevels ? (
                            <span className={styles.submenuMark}>
                              <IconChevronRightOutline14 />
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div className={styles.subHeader}>
                <button
                  type="button"
                  className={styles.backButton}
                  aria-label={t('back')}
                  onClick={() => setEffortTarget(null)}
                >
                  <span className={styles.backIcon}>
                    <IconChevronRightOutline14 />
                  </span>
                </button>
                <div className={styles.subHeading}>
                  <span className={styles.subTitle}>{t('thinkingEffort')}</span>
                  <span className={styles.subCaption}>{effortTarget.model.name}</span>
                </div>
              </div>
              <div className={clsx(styles.list, 'scrollable')}>
                {effortOptions.map((option) => {
                  const current = activeEffort === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={current}
                      className={clsx(
                        styles.effortOption,
                        current && !allEffortsSelectable && styles.effortCurrent
                      )}
                      onClick={() => retry(effortTarget, option.value)}
                    >
                      {t(option.label)}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      ) : null}
    </>
  )
}
