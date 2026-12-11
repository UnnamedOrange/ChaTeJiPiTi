import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_SYSTEM_PROMPT_ID,
  createSystemPrompt,
  deleteSystemPrompt,
  selectSystemPrompt,
  uniqueSystemPromptName,
  updateSystemPrompt,
  useSystemPrompts,
  type SystemPromptTemplate,
} from '../../services/systemPrompts.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { IconBrowseOutline16, IconChevronDownOutline14, IconCloseFill14 } from '../base/icons.js'
import styles from './SystemPromptCard.module.css'

type PendingAction = { kind: 'select'; id: string } | { kind: 'collapse' } | { kind: 'add' }

/**
 * 新对话页的系统提示词管理卡片：折叠时显示当前模板，展开后管理自定义模板。
 * 默认提示词只读且不可删除；所选模板用于之后创建的新对话。
 */
export const SystemPromptCard = () => {
  const t = useTranslate()
  const prompts = useSystemPrompts((state) => state.prompts)
  const selectedId = useSystemPrompts((state) => state.selectedId)
  const [expanded, setExpanded] = useState(false)
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SystemPromptTemplate | null>(null)
  const [focusNewDraft, setFocusNewDraft] = useState(false)
  const newBaseNameRef = useRef('')
  const nameRef = useRef<HTMLInputElement>(null)
  const contentRef = useRef<HTMLTextAreaElement>(null)

  const selected = prompts.find((prompt) => prompt.id === selectedId)
  const defaultSelected = !creating && selected === undefined
  const summaryName = creating
    ? draftName.trim() || t('systemPromptAdd')
    : (selected?.name ?? t('systemPromptDefaultName'))
  const selectedNameValue = selected?.name
  const selectedContentValue = selected?.content
  const dirty = creating
    ? draftContent.trim().length > 0 || draftName !== newBaseNameRef.current
    : selected !== undefined && (draftName !== selected.name || draftContent !== selected.content)
  const canSave = Boolean(draftName.trim() && draftContent.trim())

  // 选中项由导入、删除等外部动作改变时，重新加载编辑区；新建草稿保持自己的输入。
  useEffect(() => {
    if (creating) {
      return
    }
    setDraftName(selectedNameValue ?? '')
    setDraftContent(selectedContentValue ?? '')
  }, [creating, selectedId, selectedNameValue, selectedContentValue])

  useEffect(() => {
    if (!focusNewDraft || !creating) {
      return
    }
    const textarea = contentRef.current
    if (textarea) {
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
      setFocusNewDraft(false)
    }
  }, [creating, focusNewDraft])

  const loadDraft = (prompt: SystemPromptTemplate | undefined) => {
    setDraftName(prompt?.name ?? '')
    setDraftContent(prompt?.content ?? '')
  }

  const selectNow = (id: string) => {
    setCreating(false)
    loadDraft(prompts.find((prompt) => prompt.id === id))
    selectSystemPrompt(id)
  }

  const save = (): boolean => {
    const name = draftName.trim()
    const content = draftContent.trim()
    if (!name || !content) {
      const field = name ? contentRef : nameRef
      field.current?.focus()
      return false
    }
    if (creating) {
      const created = createSystemPrompt(name, content)
      setCreating(false)
      setDraftName(created.name)
      setDraftContent(created.content)
      return true
    }
    if (!selected || !updateSystemPrompt(selected.id, name, content)) {
      return false
    }
    setDraftName(name)
    setDraftContent(content)
    return true
  }

  const requestSelect = (id: string) => {
    if (!creating && id === selectedId) {
      return
    }
    if (dirty) {
      setPendingAction({ kind: 'select', id })
    } else {
      selectNow(id)
    }
  }

  const requestCollapse = () => {
    if (dirty) {
      setPendingAction({ kind: 'collapse' })
      return
    }
    if (creating) {
      setCreating(false)
      loadDraft(selected)
    }
    setExpanded(false)
  }

  const startNew = () => {
    const name = uniqueSystemPromptName(t('systemPromptNewName', { count: prompts.length + 1 }))
    newBaseNameRef.current = name
    setCreating(true)
    setDraftName(name)
    setDraftContent('')
    setFocusNewDraft(true)
  }

  const requestAdd = () => {
    if (dirty) {
      setPendingAction({ kind: 'add' })
    } else {
      startNew()
    }
  }

  const continuePending = () => {
    if (!pendingAction) {
      return
    }
    const action = pendingAction
    setPendingAction(null)
    if (action.kind === 'select') {
      selectNow(action.id)
    } else if (action.kind === 'collapse') {
      setExpanded(false)
    } else {
      startNew()
    }
  }

  const discardAndContinue = () => {
    setCreating(false)
    loadDraft(selected)
    continuePending()
  }

  const saveAndContinue = () => {
    if (save()) {
      continuePending()
    }
  }

  const confirmDelete = () => {
    if (!deleteTarget) {
      return
    }
    const wasSelected = deleteTarget.id === selectedId
    deleteSystemPrompt(deleteTarget.id)
    setDeleteTarget(null)
    if (wasSelected && !creating) {
      loadDraft(undefined)
    }
  }

  return (
    <div className={clsx(styles.card, expanded && styles.expanded)}>
      <button
        type="button"
        className={styles.summary}
        aria-expanded={expanded}
        onClick={() => (expanded ? requestCollapse() : setExpanded(true))}
      >
        <span className={styles.summaryIcon}>
          <IconBrowseOutline16 />
        </span>
        <span className={styles.summaryTitle}>
          {t('systemPromptTitle')}
          <span className={styles.currentName}>{summaryName}</span>
        </span>
        <span className={styles.chevron}>
          <IconChevronDownOutline14 />
        </span>
      </button>
      {expanded ? (
        <div className={styles.panel}>
          <div role="group" aria-label={t('systemPromptTitle')} className={styles.tabs}>
            <div
              className={clsx(
                styles.chip,
                styles.chipDefault,
                defaultSelected && styles.chipActive
              )}
            >
              <button
                type="button"
                className={styles.chipButton}
                aria-pressed={defaultSelected}
                onClick={() => requestSelect(DEFAULT_SYSTEM_PROMPT_ID)}
              >
                {t('systemPromptDefaultName')}
              </button>
            </div>
            {prompts.map((prompt) => (
              <div
                key={prompt.id}
                className={clsx(
                  styles.chip,
                  !creating && prompt.id === selectedId && styles.chipActive
                )}
              >
                <button
                  type="button"
                  className={styles.chipButton}
                  aria-pressed={!creating && prompt.id === selectedId}
                  title={prompt.name}
                  onClick={() => requestSelect(prompt.id)}
                >
                  {prompt.name}
                </button>
                <button
                  type="button"
                  className={styles.chipDelete}
                  aria-label={t('systemPromptDeleteNamed', { name: prompt.name })}
                  onClick={() => setDeleteTarget(prompt)}
                >
                  <IconCloseFill14 />
                </button>
              </div>
            ))}
            {creating ? (
              <div className={clsx(styles.chip, styles.chipActive, styles.chipDraft)}>
                <span className={styles.chipDraftName}>
                  {draftName.trim() || t('systemPromptAdd')}
                </span>
              </div>
            ) : (
              <button type="button" className={styles.chipAdd} onClick={requestAdd}>
                <span aria-hidden>+</span>
                {t('systemPromptAdd')}
              </button>
            )}
          </div>
          <div className={styles.editor}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('systemPromptName')}</span>
              <input
                ref={nameRef}
                className={clsx(styles.input, defaultSelected && styles.inactive)}
                value={defaultSelected ? t('systemPromptDefaultName') : draftName}
                placeholder={t('systemPromptNamePlaceholder')}
                disabled={defaultSelected}
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    contentRef.current?.focus()
                  }
                }}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{t('systemPromptContent')}</span>
              <textarea
                ref={contentRef}
                className={clsx(styles.textarea, defaultSelected && styles.inactive)}
                rows={4}
                value={defaultSelected ? DEFAULT_SYSTEM_PROMPT : draftContent}
                placeholder={t('systemPromptContentPlaceholder')}
                disabled={defaultSelected}
                onChange={(event) => setDraftContent(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault()
                    save()
                  }
                }}
              />
            </label>
            {!creating && dirty && !canSave ? (
              <div className={styles.fieldError}>{t('systemPromptEmptyFields')}</div>
            ) : null}
            <div className={styles.actions}>
              <Button
                variant="dangerOutlined"
                size="s"
                disabled={defaultSelected || creating}
                onClick={() => {
                  if (selected) {
                    setDeleteTarget(selected)
                  }
                }}
              >
                {t('delete')}
              </Button>
              <span className={styles.spacer} />
              {dirty ? <span className={styles.unsaved}>{t('systemPromptUnsaved')}</span> : null}
              <Button
                variant="primary"
                size="s"
                disabled={!canSave || !dirty}
                onClick={() => save()}
              >
                {t('systemPromptSave')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {pendingAction ? (
        <Modal
          title={t('systemPromptUnsavedTitle')}
          onClose={() => setPendingAction(null)}
          footer={
            <div className={styles.modalActions}>
              <Button variant="outlined" size="m" autoFocus onClick={() => setPendingAction(null)}>
                {t('cancel')}
              </Button>
              <Button variant="outlined" size="m" onClick={discardAndContinue}>
                {t('systemPromptDiscardChanges')}
              </Button>
              <Button variant="primary" size="m" disabled={!canSave} onClick={saveAndContinue}>
                {t('systemPromptSaveAndContinue')}
              </Button>
            </div>
          }
        />
      ) : null}
      {deleteTarget ? (
        <Modal
          title={t('systemPromptDeleteTitle')}
          onClose={() => setDeleteTarget(null)}
          footer={
            <div className={styles.modalActions}>
              <Button variant="outlined" size="m" autoFocus onClick={() => setDeleteTarget(null)}>
                {t('cancel')}
              </Button>
              <Button variant="danger" size="m" onClick={confirmDelete}>
                {t('delete')}
              </Button>
            </div>
          }
        >
          {t('systemPromptDeleteDescription', { name: deleteTarget.name })}
        </Modal>
      ) : null}
    </div>
  )
}
