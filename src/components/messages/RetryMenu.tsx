import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { providerSelectable, type ProviderModel } from '../../services/providers.js'
import { selectSessionModel, regenerateReply } from '../../services/chat/store.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconButton } from '../base/IconButton.js'
import { IconRefreshOutline16 } from '../base/icons.js'
import styles from './RetryMenu.module.css'

type Choice = {
  providerId: string
  providerName: string
  model: ProviderModel
}

/** 重试按钮旁的菜单：同模型重试，或换模型重试；换模型会提示上下文失效。 */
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
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLSpanElement,
    HTMLDivElement
  >(open, {
    side: 'top',
    align: 'start',
    offset: 6,
    maxHeight: 360,
    measureKey: open,
  })
  const close = () => setOpen(false)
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

  const others = useMemo(
    () =>
      choices.filter(
        (choice) =>
          choice.providerId !== same?.providerId || choice.model.id !== same.model.id
      ),
    [choices, same]
  )

  const groups = useMemo(() => {
    const byProvider = new Map<string, { name: string; items: Choice[] }>()
    for (const choice of others) {
      const group = byProvider.get(choice.providerId)
      if (group) {
        group.items.push(choice)
      } else {
        byProvider.set(choice.providerId, { name: choice.providerName, items: [choice] })
      }
    }
    return [...byProvider.entries()]
  }, [others])

  const retry = (choice: Choice | undefined) => {
    close()
    stopReadAloud()
    if (
      choice &&
      (choice.providerId !== selection.providerId || choice.model.id !== selection.modelId)
    ) {
      selectSessionModel(sessionId, {
        providerId: choice.providerId,
        modelId: choice.model.id,
      })
    }
    regenerateReply(sessionId, message.id)
  }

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
          onClick={() => setOpen((value) => !value)}
        />
      </span>
      {open ? (
        <div
          ref={floatingRef}
          className={styles.menu}
          style={position ?? undefined}
          role="menu"
        >
          <button type="button" role="menuitem" className={styles.action} onClick={() => retry(same)}>
            <IconRefreshOutline16 />
            <span>{t('retry')}</span>
          </button>
          <div className={styles.divider} />
          <div className={styles.sectionTitle}>{t('retryOtherModel')}</div>
          <div className={clsx(styles.list, 'scrollable')}>
            {groups.length === 0 ? (
              <div className={styles.empty}>{t('retryNoOtherModel')}</div>
            ) : (
              groups.map(([providerId, group]) => (
                <div key={providerId} className={styles.group}>
                  <div className={styles.groupLabel}>{group.name}</div>
                  <div className={styles.groupWarning}>
                    {group.items.map((choice) => (
                      <button
                        key={`${choice.providerId}:${choice.model.id}`}
                        type="button"
                        role="menuitem"
                        className={styles.option}
                        onClick={() => retry(choice)}
                      >
                        {choice.model.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </>
  )
}
