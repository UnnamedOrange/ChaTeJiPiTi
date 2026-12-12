/**
 * 思考档位声明：开关、档位与接口参数值的映射、增删档位、校验与提示。
 * 档位取值缺省为档位名，off 不发送任何参数。
 */

import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import type { ProviderModel, ThinkingLevelMap } from '../../services/providers.js'
import { IconPlusOutline16, IconTrashOutline16 } from '../base/icons.js'
import { Switch } from '../base/Switch.js'
import { Tooltip } from '../base/Tooltip.js'
import styles from './ModelReasoningEfforts.module.css'

/** Declared levels in stored order, each with the value stored for it. */
type Entries = readonly (readonly [string, unknown])[]

/** Levels a model offers when the switch is turned on. */
const INITIAL_LEVELS: readonly string[] = ['off', 'low', 'medium', 'high']

/** The wire value a level sends unless its row says otherwise; `null` is the Off entry that sends nothing. */
function defaultValue(level: string): string | null {
  return level === 'off' ? null : level
}

/** Whether a stored value is accepted: a non-empty string, or nothing for Off. */
function acceptedValue(level: string, wire: unknown): boolean {
  return typeof wire === 'string' ? wire.length > 0 : wire === null && level === 'off'
}

/** Read the declared levels from a model, preserving stored order. */
function readEfforts(model: ProviderModel): Entries | undefined {
  if (!model.capabilities.thinking) {
    return undefined
  }
  const value = model.thinkingLevelMap
  if (value === undefined || value === null) {
    return []
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  return Object.entries(value)
}

/** Replace a model's declared levels, preserving every other field. */
function withEfforts(model: ProviderModel, entries: Entries | undefined): ProviderModel {
  const capabilities = { ...model.capabilities, thinking: entries !== undefined }
  if (entries === undefined) {
    return { ...model, capabilities, thinkingLevelMap: undefined }
  }
  return {
    ...model,
    capabilities,
    thinkingLevelMap:
      entries.length === 0 ? undefined : (Object.fromEntries(entries) as ThinkingLevelMap),
  }
}

export function ModelReasoningEfforts({
  model,
  levels,
  levelsOnly,
  position,
  disabled,
  onChange,
}: {
  model: ProviderModel
  levels: readonly string[]
  levelsOnly: boolean
  position: number
  disabled: boolean
  onChange: (model: ProviderModel) => void
}) {
  const t = useTranslate()
  const stored = readEfforts(model)
  // 档位一律按固定顺序展示，off 永远在最前，不随写入顺序漂移。
  const entries =
    stored === undefined
      ? undefined
      : [...stored].sort((a, b) => {
          const left = levels.indexOf(a[0])
          const right = levels.indexOf(b[0])
          return (left < 0 ? levels.length : left) - (right < 0 ? levels.length : right)
        })
  // Only the focused field keeps its own text, so a field cleared while typing
  // stays empty although its level's name is stored.
  const [typing, setTyping] = useState<{ level: string; text: string } | undefined>(undefined)
  const label = `${t('thinkingLevels')} ${String(position)}`
  const used = entries?.map(([level]) => level) ?? []

  const write = (next: Entries | undefined): void => {
    onChange(withEfforts(model, next))
  }
  const replaceAt = (current: Entries, index: number, entry: readonly [string, unknown]): Entries =>
    current.map((existing, at) => (at === index ? entry : existing))

  const changeLevel = (
    current: Entries,
    index: number,
    from: string,
    wire: unknown,
    to: string
  ): void => {
    // Only a custom spelling between two thinking levels carries over; a value
    // still spelled as its old level, or one crossing to or from Off, resets.
    // A protocol accepting only its offered levels sends each under its own name.
    const carried =
      !levelsOnly &&
      typeof wire === 'string' &&
      wire.length > 0 &&
      wire !== from &&
      from !== 'off' &&
      to !== 'off'
    write(replaceAt(current, index, [to, carried ? wire : defaultValue(to)]))
  }

  const addLevel = (current: Entries): void => {
    const highest = Math.max(-1, ...used.map((level) => levels.indexOf(level)))
    const level =
      levels.find((candidate, index) => index > highest && !used.includes(candidate)) ??
      levels.find((candidate) => !used.includes(candidate))
    if (level === undefined) {
      return
    }
    write([...current, [level, defaultValue(level)]])
  }

  const editValue = (current: Entries, index: number, level: string, text: string): void => {
    setTyping({ level, text })
    const trimmed = text.trim()
    write(replaceAt(current, index, [level, trimmed.length === 0 ? defaultValue(level) : trimmed]))
  }

  const leaveValue = (current: Entries, index: number, level: string, wire: unknown): void => {
    setTyping(undefined)
    // Leaving a field whose stored value the adapter refuses repairs it with the level name.
    if (!acceptedValue(level, wire)) {
      write(replaceAt(current, index, [level, defaultValue(level)]))
    }
  }

  // A stored key the offered levels do not name stays selectable in its own row.
  const choicesFor = (level: string): readonly string[] => [
    ...(levels.includes(level) ? [] : [level]),
    ...levels.filter((choice) => choice === level || !used.includes(choice)),
  ]
  const initialEntries = INITIAL_LEVELS.filter((level) => levels.includes(level)).map(
    (level) => [level, defaultValue(level)] as const
  )

  const refused = entries?.some(([level, wire]) => !acceptedValue(level, wire)) === true
  const missingLevel = entries !== undefined && !used.some((level) => level !== 'off')
  const outside =
    levelsOnly &&
    entries?.some(([level, wire]) => !levels.includes(level) || wire !== level) === true

  return (
    <div className={styles.modelReasoning} role="group" aria-label={label}>
      <div className={styles.modelReasoningHead}>
        <span className={styles.modelReasoningLabel}>
          {t('thinkingLevels')}
          <Tooltip content={t('thinkingHelpText')}>
            <button type="button" className={styles.helpButton} aria-label={t('thinkingHelp')}>
              ?
            </button>
          </Tooltip>
        </span>
        <Switch
          checked={entries !== undefined}
          label={label}
          disabled={disabled}
          onChange={(on) => {
            write(on ? initialEntries : undefined)
          }}
        />
      </div>
      {entries === undefined ? null : (
        <>
          {entries.length > 0 ? (
            <div className={styles.modelReasoningRow} aria-hidden="true">
              <span className={styles.modelFieldLabel}>{t('thinkingLevel')}</span>
              <span className={styles.modelFieldLabel}>{t('thinkingLevelValue')}</span>
              <span />
            </div>
          ) : null}
          {entries.map(([level, wire], index) => (
            <div key={index} className={styles.modelReasoningRow}>
              <select
                className={`${styles.input} ${styles.selectInput}`}
                value={level}
                aria-label={`${t('thinkingLevel')} ${String(index + 1)}`}
                disabled={disabled}
                onChange={(event) => {
                  changeLevel(entries, index, level, wire, event.target.value)
                }}
              >
                {choicesFor(level).map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </select>
              <input
                className={`${styles.input} ${styles.modelReasoningValueInput}`}
                type="text"
                value={
                  level === 'off'
                    ? ''
                    : typing?.level === level
                      ? typing.text
                      : typeof wire === 'string'
                        ? wire
                        : ''
                }
                placeholder={level === 'off' ? t('thinkingOffValue') : level}
                aria-label={`${level} ${t('thinkingLevelValue')}`}
                aria-invalid={!acceptedValue(level, wire)}
                disabled={disabled || level === 'off' || levelsOnly}
                onChange={(event) => {
                  editValue(entries, index, level, event.target.value)
                }}
                onBlur={() => {
                  leaveValue(entries, index, level, wire)
                }}
              />
              <button
                type="button"
                className={`${styles.iconButton} ${styles.iconButtonDanger}`}
                aria-label={`${t('thinkingRemoveLevel')} ${level}`}
                title={t('thinkingRemoveLevel')}
                disabled={disabled}
                onClick={() => {
                  write(entries.filter((_entry, at) => at !== index))
                }}
              >
                <IconTrashOutline16 />
              </button>
            </div>
          ))}
          {outside ? (
            <p className={styles.error}>{t('thinkingLevelsOnly')}</p>
          ) : refused ? (
            <p className={styles.error}>{t('thinkingValueRequired')}</p>
          ) : missingLevel ? (
            <p className={styles.error}>{t('thinkingNeedsLevel')}</p>
          ) : null}
          <button
            type="button"
            className={styles.addModelButton}
            disabled={disabled || levels.every((level) => used.includes(level))}
            onClick={() => {
              addLevel(entries)
            }}
          >
            <IconPlusOutline16 />
            {t('thinkingAddLevel')}
          </button>
        </>
      )}
    </div>
  )
}
