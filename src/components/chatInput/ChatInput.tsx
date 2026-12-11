import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IconCheckOutline16,
  IconGlobeLanguageOutline14,
  IconPaperclipOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from '../base/icons.js'
import { useSettings } from '../../services/settings.js'
import {
  acceptsAttachment,
  findModel,
  normalizeThinkingEffort,
  thinkingLevelsOf,
  type ThinkingEffort,
  type ThinkingLevel,
} from '../../services/providers.js'
import { useIsMobile } from '../../app/viewport.js'
import {
  modelCanSearch,
  selectSessionThinking,
  sendMessage,
  stopReply,
  toggleSessionSearch,
  useChatStore,
} from '../../services/chat/store.js'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import {
  addDraftFiles,
  EMPTY_DRAFT,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { Tooltip } from '../base/Tooltip.js'
import { ensureApiKey, ensureDeepSeekApiKey } from '../settings/settingsDialogState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import {
  ACCEPT,
  ACCEPT_IMAGE,
  isImage,
  resolveMimeType,
  uploadAttachment,
  useUploads,
} from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { useVoiceInput } from './useVoiceInput.js'
import { VoiceButton } from './VoiceButton.js'
import { Spectrum } from './Spectrum.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

const THINKING_LEVEL_LABELS: Readonly<Record<ThinkingLevel, TranslationKey>> = {
  minimal: 'thinkingEffortMinimal',
  low: 'thinkingEffortLow',
  medium: 'thinkingEffortMedium',
  high: 'thinkingEffortHigh',
  xhigh: 'thinkingEffortXhigh',
  max: 'thinkingEffortMax',
}

/** 输入框：自适应高度的文本框 + 文件 + 深度思考强度与智能搜索开关 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const draft = useDrafts((state) => state.drafts.get(sessionId) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const setText = (value: string) => setDraftText(sessionId, value)
  const providers = useSettings((state) => state.providers)
  const selection = useSettings((state) => state.selection)
  const selected = findModel(providers, selection)
  const model = selected?.model
  const thinkingEffort = useSettings((state) => state.thinkingEffort)
  const effectiveThinkingEffort = model?.capabilities.thinking
    ? normalizeThinkingEffort(model, thinkingEffort)
    : 'off'
  const thinking = effectiveThinkingEffort !== 'off'
  const thinkingLevel =
    effectiveThinkingEffort === 'default' || effectiveThinkingEffort === 'off'
      ? null
      : effectiveThinkingEffort
  const thinkingLabel = thinkingLevel
    ? t('thinkingEffortDisplay', { level: t(THINKING_LEVEL_LABELS[thinkingLevel]) })
    : t('thinkingSwitch')
  const thinkingLevels = model ? thinkingLevelsOf(model) : []
  const hasThinkingOptions = thinkingLevels.length > 0
  const thinkingOptions: { value: ThinkingEffort; label: TranslationKey }[] = [
    { value: 'off', label: 'thinkingEffortOff' },
    { value: 'default', label: 'thinkingEffortDefault' },
    ...thinkingLevels.map((level) => ({
      value: level,
      label: THINKING_LEVEL_LABELS[level],
    })),
  ]
  const [thinkingOpen, setThinkingOpen] = useState(false)
  const searchPreference = useSettings((state) => state.search)
  const searchAvailable = model ? modelCanSearch(model) : false
  const search = searchPreference && searchAvailable
  const allowsFiles = model?.capabilities.files === true
  const allowsImages = model?.capabilities.images === true
  const canAttach = allowsFiles || allowsImages
  const uploading = allowsFiles ? selected?.provider : null
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const draftReady = useUploads(
    (state) => prepareDraftMessage(draft, state.tasks, allowsFiles, selected?.provider.id) !== null
  )
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const togglesRef = useRef<HTMLDivElement>(null)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(thinkingOpen, { side: 'bottom', align: 'start', offset: 6 })
  useDismiss(thinkingOpen, [anchorRef, floatingRef], () => setThinkingOpen(false), {
    captureEscape: true,
  })

  useEffect(() => {
    setThinkingOpen(false)
  }, [sessionId, selection.providerId, selection.modelId])

  useEffect(() => {
    if (!hasThinkingOptions) {
      setThinkingOpen(false)
    }
  }, [hasThinkingOptions])

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [t])

  const acceptFiles = (files: File[]) => {
    if (files.length === 0 || useChatStore.getState().importingHistory) {
      return
    }
    if (!selected || !canAttach) {
      showToast({ key: 'modelNoAttachments' })
      return
    }
    // 只支持图片的模型拒绝文档，避免附件被静默丢弃。
    const accepted = allowsFiles ? files : files.filter((file) => isImage(resolveMimeType(file)))
    if (accepted.length !== files.length) {
      showToast({ key: 'modelImagesOnly' })
      if (accepted.length === 0) {
        return
      }
    }
    if (!ensureApiKey()) {
      return
    }
    const error = addDraftFiles(
      sessionId,
      accepted,
      allowsFiles
        ? {
            id: selected.provider.id,
            baseUrl: selected.provider.baseUrl,
            apiKey: selected.provider.apiKey ?? '',
          }
        : null
    )
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (allowsFiles && uploading && !useChatStore.getState().importingHistory && ensureApiKey()) {
        retryDraftAttachment(sessionId, id, {
          id: uploading.id,
          baseUrl: uploading.baseUrl,
          apiKey: uploading.apiKey ?? '',
        })
      }
    },
    [allowsFiles, sessionId, uploading]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(sessionId, id)
      }
    },
    [sessionId]
  )
  // 切换模型后，没有对应当前供应商上传任务的附件补传。
  useEffect(() => {
    if (!allowsFiles || !uploading) {
      return
    }
    const tasks = useUploads.getState().tasks
    for (const attachment of attachments) {
      const task = tasks[attachment.id]
      if (task?.status === 'done' && task.providerId === uploading.id) {
        continue
      }
      void uploadAttachment(
        {
          id: uploading.id,
          baseUrl: uploading.baseUrl,
          apiKey: uploading.apiKey ?? '',
        },
        attachment.id,
        attachment.file,
        attachment.file.name,
        attachment.isImage
      ).catch(() => {})
    }
  }, [allowsFiles, attachments, uploading])
  const dragging = useFileDrop(acceptFiles)

  /** 转写结果插入到光标处，并把光标移到插入内容之后 */
  const voice = useVoiceInput(sessionId, (transcript) => {
    const textarea = textareaRef.current
    const current = getDraft(sessionId).text
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? current.length
    setText(current.slice(0, start) + transcript + current.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      textarea?.setSelectionRange(start + transcript.length, start + transcript.length)
    })
  })

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  const cancelVoice = voice.cancel
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  // 移动端录音时用频谱替代输入框内容
  const recording = voice.status === 'recording'

  const unsupportedAttachments =
    model !== undefined && attachments.some((file) => !acceptsAttachment(model, file.isImage))

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend =
    !importingHistory &&
    !streaming &&
    voice.status === 'idle' &&
    draftReady &&
    !unsupportedAttachments

  const send = () => {
    if (
      useChatStore.getState().importingHistory ||
      voice.status !== 'idle' ||
      unsupportedAttachments ||
      !prepareDraftMessage(
        getDraft(sessionId),
        useUploads.getState().tasks,
        allowsFiles,
        selected?.provider.id
      )
    ) {
      return
    }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (!ensureApiKey() || !sendMessage(sessionId)) {
      return
    }
    stopReadAloud()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  return (
    <div
      className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      <DraftAttachments
        items={attachments}
        local={!allowsFiles}
        onRetry={retryFile}
        onRemove={removeFile}
      />
      <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={clsx(styles.textarea, recording && isMobile && styles.textareaHidden)}
          placeholder={t('chatInputPlaceholderChat')}
          rows={2}
          // 移动端不自动聚焦，避免一打开就弹出键盘
          autoFocus={!isMobile}
          disabled={importingHistory}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onMouseDown={(event) => {
            // 首次点击时手动聚焦，避免 Safari 把整个页面滚到输入框位置。
            if (isMobile && event.button === 0 && document.activeElement !== event.currentTarget) {
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              acceptFiles(files)
            }
          }}
        />
        {recording && isMobile ? <Spectrum getAnalyser={voice.getAnalyser} /> : null}
        <div className={styles.mirror} aria-hidden>
          {`${text}\n`}
        </div>
      </div>
      <div className={styles.functionRow}>
        {/* 深度思考 / 智能搜索开关只在当前模型声明对应能力时可用 */}
        <div ref={togglesRef} className={styles.toggles}>
          <Tooltip
            content={t(
              model?.capabilities.thinking ? 'deactivatedThinkTooltip' : 'modelNoThinking'
            )}
          >
            <button
              ref={(node) => {
                anchorRef.current = node
              }}
              type="button"
              className={clsx(styles.toggle, thinking && styles.selected)}
              aria-label={thinkingLabel}
              aria-pressed={thinking}
              aria-haspopup={hasThinkingOptions ? 'menu' : undefined}
              aria-expanded={hasThinkingOptions ? thinkingOpen : undefined}
              disabled={!model?.capabilities.thinking}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => {
                if (!hasThinkingOptions) {
                  selectSessionThinking(sessionId, thinking ? 'off' : 'default')
                  return
                }
                if (thinkingOpen) {
                  setThinkingOpen(false)
                  selectSessionThinking(sessionId, thinking ? 'off' : 'default')
                  return
                }
                setThinkingOpen(true)
              }}
            >
              <IconThinkOutline14 />
              <span className={styles.toggleLabel}>{thinkingLabel}</span>
            </button>
          </Tooltip>
          {thinkingOpen && hasThinkingOptions
            ? createPortal(
                <div
                  ref={floatingRef}
                  className={styles.thinkingMenu}
                  style={position ?? undefined}
                  role="menu"
                  aria-label={t('thinkingEffort')}
                >
                  {thinkingOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={effectiveThinkingEffort === option.value}
                      className={styles.thinkingOption}
                      onClick={() => {
                        selectSessionThinking(sessionId, option.value)
                        setThinkingOpen(false)
                      }}
                    >
                      <span>{t(option.label)}</span>
                      {effectiveThinkingEffort === option.value ? (
                        <span className={styles.thinkingCheck}>
                          <IconCheckOutline16 />
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>,
                document.body
              )
            : null}
          <Tooltip
            content={t(
              searchAvailable
                ? 'deactivatedSearchTooltip'
                : model?.protocol === 'openai-completions' || model?.capabilities.search
                  ? 'searchRequiresDeepSeekKey'
                  : 'modelNoSearch'
            )}
          >
            <button
              type="button"
              className={clsx(styles.toggle, search && styles.selected)}
              aria-label={t('search')}
              aria-pressed={search}
              disabled={!searchAvailable}
              onClick={() => toggleSessionSearch(sessionId)}
            >
              <IconGlobeLanguageOutline14 />
              <span className={styles.toggleLabel}>{t('search')}</span>
            </button>
          </Tooltip>
        </div>
        <div className={styles.right}>
          <VoiceButton
            status={voice.status}
            disabled={!voice.available}
            seconds={voice.seconds}
            onClick={() => {
              if (
                voice.status !== 'idle' ||
                (!useChatStore.getState().importingHistory && ensureDeepSeekApiKey())
              ) {
                void voice.toggle()
              }
            }}
          />
          <IconButton
            size="m"
            tone="primary"
            icon={<IconPaperclipOutline16 />}
            tooltip={t(canAttach ? 'uploadFile' : 'modelNoAttachments')}
            disabled={importingHistory || !canAttach}
            onClick={() => ensureApiKey() && fileInputRef.current?.click()}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={allowsFiles ? ACCEPT : ACCEPT_IMAGE}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
      {dragging ? <DragMask /> : null}
    </div>
  )
}
