import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  formatCost,
  formatCostTime,
  formatThroughput,
  formatTokens,
  getCostThroughput,
  getMessageBilling,
} from '../../services/billing.js'
import type { AssistantMessage } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { IconChevronDownOutline14, IconChevronRightOutline14 } from '../base/icons.js'
import styles from './TurnCost.module.css'

/**
 * 每条回答下方的本轮费用与吞吐量：默认显示金额和每秒 tokens，展开后列出 token 与各次请求。
 * 费用与耗时快照随消息保存，重新打开会话后仍可直接显示。
 */
export const TurnCost = ({ message }: { message: AssistantMessage }) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const [open, setOpen] = useState(false)
  const billing = useMemo(() => getMessageBilling(message), [message])
  if (billing.calls === 0 && billing.tools.length === 0 && billing.speech.length === 0) {
    return null
  }
  const single = billing.requests.length === 1 ? billing.requests[0] : null
  const toolGroups = (['search', 'fetch'] as const).map((kind) => {
    const costs = billing.tools.filter((cost) => cost.kind === kind)
    return {
      kind,
      amount: costs.reduce((sum, cost) => sum + cost.amount, 0),
      count: costs.reduce((sum, cost) => sum + cost.quantity, 0),
      lastAt: costs.at(-1)?.at,
    }
  })
  return (
    <div className={styles.container}>
      <button
        type="button"
        className={styles.summary}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.label}>{t('turnCostLabel')}</span>
        <span className={styles.value}>{formatCost(billing.amount)}</span>
        {billing.throughput !== null ? (
          <>
            <span className={styles.separator} aria-hidden>
              ·
            </span>
            <span className={styles.throughput}>{formatThroughput(billing.throughput)}</span>
          </>
        ) : null}
        {open ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
      </button>
      {open ? (
        <div className={styles.panel} role="region" aria-label={t('costDetails')}>
          <div className={styles.panelTitle}>{t('costDetails')}</div>
          {billing.requests.length > 0 ? (
            <div className={styles.section}>
              <div className={styles.row}>
                <span>{t('turnCostLabel')}</span>
                <span className={styles.amount}>{formatCost(billing.tokenAmount)}</span>
              </div>
              {billing.throughput !== null ? (
                <div className={styles.row}>
                  <span>{t('costThroughput')}</span>
                  <span className={styles.amount}>{formatThroughput(billing.throughput)}</span>
                </div>
              ) : null}
              <div className={styles.hint}>
                {t('costInput')} {formatTokens(billing.tokens.input)} · {t('costCache')}{' '}
                {formatTokens(billing.tokens.cacheRead + billing.tokens.cacheCreation)} ·{' '}
                {t('costOutput')} {formatTokens(billing.tokens.output)}
              </div>
              {single ? (
                <div className={styles.hint}>
                  {formatCostTime(single.at, locale)}
                  {single.peak ? ` · ${t('costPeak')}` : ''}
                </div>
              ) : null}
            </div>
          ) : null}
          {billing.titles.length > 0 ? (
            <div className={styles.section}>
              {billing.titles.map((cost) => {
                const throughput = getCostThroughput(cost)
                return (
                  <div key={cost.requestId} className={styles.entry}>
                    <div className={styles.entryHead}>
                      <span className={styles.entryTitle}>
                        {t('costTitle')}
                        {cost.peak ? <span className={styles.peak}>{t('costPeak')}</span> : null}
                        <span className={styles.entryTime}>
                          {formatCostTime(cost.at, locale)}
                        </span>
                      </span>
                      <span className={styles.amount}>{formatCost(cost.amount)}</span>
                    </div>
                    <div className={styles.hint}>
                      {t('costInput')} {formatTokens(cost.usage.input_tokens)} · {t('costCache')}{' '}
                      {formatTokens(
                        cost.usage.cache_read_input_tokens +
                          cost.usage.cache_creation_input_tokens
                      )}{' '}
                      · {t('costOutput')} {formatTokens(cost.usage.output_tokens)}
                      {throughput !== null ? ` · ${formatThroughput(throughput)}` : ''}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}
          {billing.tools.length > 0
            ? toolGroups.map(({ kind, amount, count, lastAt }) =>
                lastAt === undefined ? null : (
                  <div key={kind} className={styles.section}>
                    <div className={styles.entry}>
                      <div className={styles.entryHead}>
                        <span className={styles.entryTitle}>
                          {t(kind === 'search' ? 'costToolSearch' : 'costToolFetch')}
                          <span className={styles.entryTime}>
                            {formatCostTime(lastAt, locale)}
                          </span>
                        </span>
                        <span className={styles.amount}>{formatCost(amount)}</span>
                      </div>
                      <div className={styles.hint}>
                        {t('costToolRequests', { count })}
                      </div>
                    </div>
                  </div>
                )
              )
            : null}
          {billing.speech.length > 0 ? (
            <div className={styles.section}>
              {billing.speech.map((cost) => (
                <div key={cost.requestId} className={styles.entry}>
                  <div className={styles.entryHead}>
                    <span className={styles.entryTitle}>
                      {t(cost.kind === 'tts' ? 'costSpeechOutput' : 'costSpeechInput')}
                      <span className={styles.entryTime}>{formatCostTime(cost.at, locale)}</span>
                    </span>
                    <span className={styles.amount}>{formatCost(cost.amount)}</span>
                  </div>
                  <div className={styles.hint}>
                    {t(cost.unit === 'character' ? 'costSpeechCharacters' : 'costSpeechSeconds', {
                      count: cost.quantity,
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {billing.requests.length > 1 ? (
            <div className={styles.section}>
              {billing.requests.map((cost, index) => {
                const throughput = getCostThroughput(cost)
                return (
                  <div key={cost.requestId} className={styles.entry}>
                    <div className={styles.entryHead}>
                      <span className={styles.entryTitle}>
                        {t('costRequest', { index: index + 1 })}
                        {cost.peak ? <span className={styles.peak}>{t('costPeak')}</span> : null}
                        <span className={styles.entryTime}>
                          {formatCostTime(cost.at, locale)}
                        </span>
                      </span>
                      <span className={styles.amount}>{formatCost(cost.amount)}</span>
                    </div>
                    <div className={styles.hint}>
                      {t('costInput')} {formatTokens(cost.usage.input_tokens)} · {t('costCache')}{' '}
                      {formatTokens(
                        cost.usage.cache_read_input_tokens +
                          cost.usage.cache_creation_input_tokens
                      )}{' '}
                      · {t('costOutput')} {formatTokens(cost.usage.output_tokens)}
                      {throughput !== null ? ` · ${formatThroughput(throughput)}` : ''}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}
          <div className={styles.footnote}>{t('costEstimated')}</div>
        </div>
      ) : null}
    </div>
  )
}
