import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import {
  acceptsAttachment,
  providerSelectable,
  type ProviderModel,
} from '../../services/providers.js'
import { getDraft } from '../../services/chat/drafts.js'
import { selectSessionModel } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconCheckOutline16, IconChevronDownOutline14 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import styles from './ModelPicker.module.css'

type Choice = {
  providerId: string
  providerName: string
  model: ProviderModel
}

/**
 * 左上角模型选择器：按供应商分组列出所有已添加的模型，支持搜索、
 * 键盘上下移动与回车选择。选择只改当前界面，上次实际使用的模型由发送与重试记录。
 */
export const ModelPicker = ({
  sessionId,
  wide = false,
}: {
  sessionId: string | null
  wide?: boolean
}) => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const selection = useSettings((state) => state.selection)
  const recorded = useSettings((state) =>
    sessionId === null ? undefined : state.sessionModels[sessionId]
  )
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'bottom',
    align: 'start',
    offset: 6,
    measureKey: query,
  })

  const close = (restoreFocus = false) => {
    setOpen(false)
    setQuery('')
    if (restoreFocus) {
      queueMicrotask(() => triggerRef.current?.focus())
    }
  }
  useDismiss(open, [anchorRef, floatingRef], () => close(true), { captureEscape: true })

  const selectable = useMemo(
    () =>
      providers.filter(
        (provider) => provider.models.length > 0 && providerSelectable(provider)
      ),
    [providers]
  )
  const choices = useMemo<Choice[]>(
    () =>
      selectable.flatMap((provider) =>
        provider.models.map((model) => ({
          providerId: provider.id,
          providerName: provider.name,
          model,
        }))
      ),
    [selectable]
  )
  const current = useMemo(
    () =>
      choices.find(
        (choice) =>
          choice.providerId === selection.providerId && choice.model.id === selection.modelId
      ),
    [choices, selection]
  )

  useEffect(() => {
    if (choices.length <= 1) {
      setOpen(false)
    }
  }, [choices.length])

  const showSearch = choices.length > 4
  const normalized = query.trim().toLowerCase()
  const groups = useMemo(() => {
    const filtered =
      normalized.length === 0
        ? choices
        : choices.filter(
            (choice) =>
              choice.model.name.toLowerCase().includes(normalized) ||
              choice.model.id.toLowerCase().includes(normalized) ||
              choice.providerName.toLowerCase().includes(normalized)
          )
    const byProvider = new Map<string, { name: string; items: Choice[] }>()
    for (const choice of filtered) {
      const group = byProvider.get(choice.providerId)
      if (group) {
        group.items.push(choice)
      } else {
        byProvider.set(choice.providerId, { name: choice.providerName, items: [choice] })
      }
    }
    return [...byProvider.entries()]
  }, [choices, normalized])

  const choose = (choice: Choice) => {
    if (choice.providerId === selection.providerId && choice.model.id === selection.modelId) {
      close(true)
      return
    }
    selectSessionModel(sessionId, {
      providerId: choice.providerId,
      modelId: choice.model.id,
    })
    const draft = getDraft(sessionId)
    if (draft.attachments.some((file) => !acceptsAttachment(choice.model, file.isImage))) {
      showToast({ key: 'modelAttachmentsIncompatible' })
    }
    close(true)
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitemradio"]') ?? []
    )
    if (items.length === 0) {
      return
    }
    event.preventDefault()
    const active = items.findIndex((item) => item === document.activeElement)
    const next =
      active === -1
        ? event.key === 'ArrowDown'
          ? 0
          : items.length - 1
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  const label =
    current?.model.name ?? choices[0]?.model.name ?? t('modelPickerModel')
  const selectableCount = choices.length
  const pendingWarning =
    recorded !== undefined &&
    (recorded.providerId !== selection.providerId ||
      recorded.modelId !== selection.modelId)

  return (
    <>
      <button
        ref={(node) => {
          triggerRef.current = node
          anchorRef.current = node
        }}
        type="button"
        className={clsx(
          styles.trigger,
          wide && styles.triggerWide,
          open && styles.triggerOpen,
          pendingWarning && styles.triggerWarning
        )}
        aria-label={
          selectableCount < 2 ? label : t('modelPickerAria', { model: label })
        }
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={selectableCount < 2}
        title={
          current
            ? `${current.providerName} · ${current.model.name}${
                pendingWarning ? ` · ${t('modelPickerPending')}` : ''
              }`
            : label
        }
        onClick={() => (open ? close(true) : setOpen(true))}
      >
        <span className={styles.triggerLabel}>{label}</span>
        <span className={styles.chevron}>
          <IconChevronDownOutline14 />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={(node) => {
                menuRef.current = node
                floatingRef.current = node
              }}
              className={styles.menu}
              style={position ?? undefined}
              role="menu"
              aria-label={t('modelPickerMenu')}
              onKeyDown={onMenuKeyDown}
            >
              {showSearch ? (
                <input
                  className={styles.search}
                  type="search"
                  value={query}
                  placeholder={t('modelPickerSearch')}
                  aria-label={t('modelPickerSearch')}
                  autoFocus
                  onChange={(event) => setQuery(event.target.value)}
                />
              ) : null}
              <div className={clsx(styles.groups, 'scrollable')}>
                {groups.map(([providerId, group]) => (
                  <div key={providerId} className={styles.group}>
                    {selectable.length > 1 ? (
                      <div className={styles.groupLabel}>{group.name}</div>
                    ) : null}
                    {group.items.map((choice) => {
                      const selected =
                        choice.providerId === selection.providerId &&
                        choice.model.id === selection.modelId
                      const isRecorded =
                        recorded !== undefined &&
                        choice.providerId === recorded.providerId &&
                        choice.model.id === recorded.modelId
                      const warning = selected && pendingWarning
                      return (
                        <button
                          key={`${choice.providerId}:${choice.model.id}`}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          className={clsx(
                            styles.option,
                            selected && styles.optionSelected,
                            warning && styles.optionWarning
                          )}
                          title={
                            isRecorded
                              ? t('modelPickerLastUsed')
                              : warning
                                ? t('modelPickerPending')
                                : undefined
                          }
                          onClick={() => choose(choice)}
                        >
                          <span className={styles.optionCopy}>
                            <span className={styles.modelName}>{choice.model.name}</span>
                          </span>
                          {isRecorded ? (
                            <span
                              className={styles.recordedMark}
                              title={t('modelPickerLastUsed')}
                            />
                          ) : null}
                          {selected ? (
                            <span className={styles.check}>
                              <IconCheckOutline16 />
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ))}
                {groups.length === 0 ? (
                  <div className={styles.empty}>
                    {choices.length === 0 ? t('modelPickerNoModels') : t('modelPickerNoMatch')}
                  </div>
                ) : null}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
