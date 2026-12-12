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
  modelCanSearch,
  selectSessionModel,
  selectSessionSearch,
  selectSessionThinking,
  regenerateReply,
} from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { Tooltip } from '../base/Tooltip.js'
import {
  IconChevronRightOutline14,
  IconGlobeLanguageOutline14,
  IconRefreshOutline16,
} from '../base/icons.js'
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
 * 重试菜单：顶部是原样重试与切换联网状态的重试，回答当时联网则改为不带联网重试；
 * 下方按供应商列出全部模型，该条回答实际使用的模型以浅蓝底标出。带思考能力的模型
 * 可进入二级菜单选择思考强度，同样标出实际使用的强度。目录声明支持对话中切换强度的
 * 模型，二级菜单整体浅蓝。高亮只取自回答记录，没有记录或对应模型当前不可选时不标出。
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

  /** 该条回答实际使用的模型；没有记录或对应模型当前不可选时保持未定义，不回退到当前选择。 */
  const usedChoice = useMemo(
    () =>
      choices.find(
        (choice) =>
          choice.model.id === message.model &&
          (message.providerId == null || choice.providerId === message.providerId)
      ),
    [choices, message.model, message.providerId]
  )

  /** 顶部重试按这条回答的模型发出；回答没有可用记录时回退到当前选择。 */
  const retryChoice =
    usedChoice ??
    choices.find(
      (choice) =>
        choice.providerId === selection.providerId && choice.model.id === selection.modelId
    ) ??
    null
  const searchAvailable = retryChoice !== null && modelCanSearch(retryChoice.model)
  const usedSearch = message.search === true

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

  const messageEffort = message.thinkingEffort ?? (message.thinking === true ? 'default' : 'off')
  /** 顶部重试沿用回答的模型与强度；指定联网状态时同步到输入框的联网开关。 */
  const retryAsRecorded = (search?: boolean) => {
    close()
    stopReadAloud()
    if (search !== undefined) {
      selectSessionSearch(sessionId, search)
    }
    regenerateReply(sessionId, message.id, {
      ...(usedChoice
        ? {
            selection: {
              providerId: usedChoice.providerId,
              modelId: usedChoice.model.id,
            },
            thinkingEffort: messageEffort,
          }
        : {}),
    })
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
  /** 二级菜单对应这条回答实际使用的模型时给出历史强度，否则不标出。 */
  const usedEffort =
    effortTarget === null ||
    effortTarget.model.id !== message.model ||
    (message.providerId != null && effortTarget.providerId !== message.providerId)
      ? null
      : normalizeThinkingEffort(effortTarget.model, messageEffort)
  const allEffortsSelectable = effortTarget?.model.midConvoEffort === true

  const messageModel =
    providers
      .filter((provider) => message.providerId == null || provider.id === message.providerId)
      .flatMap((provider) => provider.models)
      .find((model) => model.id === message.model) ?? null
  const messageModelName = messageModel?.name ?? message.model ?? t('modelPickerModel')
  const recordedEffortLabel =
    messageEffort === 'off'
      ? t('usedThinkingOff')
      : messageEffort === 'default'
        ? t('usedThinkingDefault')
        : t(THINKING_LEVEL_LABELS[messageEffort])
  const effortLabel =
    messageModel === null
      ? recordedEffortLabel
      : messageModel.capabilities.thinking === false
        ? null
        : thinkingLevelsOf(messageModel).length === 0
          ? messageEffort === 'off'
            ? null
            : t('usedThinkingOn')
          : recordedEffortLabel
  const usedLabel =
    effortLabel === null
      ? t('usedModelOnly', { model: messageModelName })
      : t('usedModel', { model: messageModelName, effort: effortLabel })

  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        <Tooltip content={usedLabel} placement="bottom">
          <IconButton
            icon={<IconRefreshOutline16 />}
            aria-label={t('regenerate')}
            disabled={disabled}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => (open ? close() : setOpen(true))}
          />
        </Tooltip>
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
            <>
              <div className={styles.actions}>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.option}
                  onClick={() => retryAsRecorded()}
                >
                  <span className={styles.optionIcon}>
                    <IconRefreshOutline16 />
                  </span>
                  <span className={styles.modelName}>
                    {retryChoice === null
                      ? t('retry')
                      : t('retryWithModel', { model: retryChoice.model.name })}
                  </span>
                </button>
                {searchAvailable ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.option}
                    onClick={() => retryAsRecorded(!usedSearch)}
                  >
                    <span className={styles.optionIcon}>
                      <IconGlobeLanguageOutline14 />
                    </span>
                    <span className={styles.modelName}>
                      {t(usedSearch ? 'retryWithoutSearch' : 'retryWithSearch')}
                    </span>
                  </button>
                ) : null}
              </div>
              <div className={styles.divider} role="separator" />
              <div className={clsx(styles.list, styles.modelList, 'scrollable')}>
                {groups.length === 0 ? (
                  <div className={styles.empty}>{t('retryNoOtherModel')}</div>
                ) : (
                  groups.map(([providerId, group]) => (
                    <div key={providerId} className={styles.group}>
                      <div className={styles.groupLabel}>{group.name}</div>
                      {group.items.map((choice) => {
                        const current =
                          usedChoice !== undefined &&
                          choice.providerId === usedChoice.providerId &&
                          choice.model.id === usedChoice.model.id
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
            </>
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
                  const current = usedEffort === option.value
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
