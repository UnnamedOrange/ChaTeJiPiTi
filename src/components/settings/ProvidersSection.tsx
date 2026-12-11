import clsx from 'clsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { fetchAvailableModels } from '../../services/api/client.js'
import {
  loadProviderCatalog,
  refreshCatalogManifest,
  refreshConfiguredProviders,
  useCatalog,
} from '../../services/catalog.js'
import {
  MANUAL_CAPABILITIES,
  THINKING_LEVELS,
  isProviderId,
  providerFromCatalog,
  type ModelCapabilities,
  type Provider,
  type ProviderModel,
  type ThinkingLevel,
  type ThinkingLevelMap,
} from '../../services/providers.js'
import {
  addProvider,
  removeProvider,
  setProviderModels,
  updateProvider,
  useSettings,
} from '../../services/settings.js'
import { ApiKeyField } from './ApiKeyField.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { IconPlusOutline16, IconRefreshOutline16, IconTrashOutline16 } from '../base/icons.js'
import { formatTokenCount, parseTokenCount } from '../../utils/format.js'
import styles from './Settings.module.css'

const CAPABILITIES: readonly { key: keyof ModelCapabilities; label: TranslationKey }[] = [
  { key: 'images', label: 'capabilityImages' },
  { key: 'thinking', label: 'capabilityThinking' },
]

const THINKING_LEVEL_OPTIONS = ['off', ...THINKING_LEVELS] as const

/** 模型与供应商设置：内置 DeepSeek、开源目录供应商与手动供应商共用一张列表。 */
export const ProvidersSection = () => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const selection = useSettings((state) => state.selection)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [modelProviderId, setModelProviderId] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  // 没有 DeepSeek Key 时优先把焦点放在官方 Key；有 Key 时聚焦当前模型所在供应商。
  const focusProviderId = providers.find((provider) => provider.id === 'deepseek')?.apiKey
    ? selection.providerId
    : 'deepseek'

  const refreshAll = async () => {
    setRefreshing(true)
    try {
      await refreshCatalogManifest()
      await refreshConfiguredProviders()
      showToast({ key: 'providerCatalogRefreshed' })
    } catch {
      showToast({ key: 'providerCatalogLoadFailed', type: 'error' })
    } finally {
      setRefreshing(false)
    }
  }

  const editingProvider = providers.find((provider) => provider.id === editing)
  const modelProvider = providers.find((provider) => provider.id === modelProviderId)

  return (
    <div className={styles.providers}>
      <div className={styles.providersHead}>
        <div className={styles.providersCopy}>
          <div className={styles.providersTitle}>{t('providersTitle')}</div>
          <div className={styles.description}>{t('providersDescription')}</div>
        </div>
        <div className={styles.providersActions}>
          <Button
            variant="outlined"
            size="m"
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={() => void refreshAll()}
          >
            <IconRefreshOutline16 />
            {t(refreshing ? 'providerCatalogRefreshing' : 'providerCatalogRefresh')}
          </Button>
          <Button variant="outlined" size="m" onClick={() => setAdding(true)}>
            <IconPlusOutline16 />
            {t('providerAdd')}
          </Button>
        </div>
      </div>
      <div className={styles.providerList}>
        {providers.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            autoFocusKey={provider.id === focusProviderId}
            onEditModels={() => setEditing(provider.id)}
            onFetchModels={() => setModelProviderId(provider.id)}
          />
        ))}
      </div>
      {adding ? <AddProviderDialog onClose={() => setAdding(false)} /> : null}
      {modelProvider ? (
        <CatalogModelPicker
          provider={modelProvider}
          onClose={() => setModelProviderId(null)}
        />
      ) : null}
      {editingProvider ? (
        <Modal
          title={t('providerEditModelsTitle', { name: editingProvider.name })}
          className={styles.providerDialog}
          mainClassName={styles.providerDialogMain}
          onClose={() => setEditing(null)}
          footer={
            <Button variant="outlined" onClick={() => setEditing(null)}>
              {t('close')}
            </Button>
          }
        >
          <ProviderModelsEditor
            models={editingProvider.models}
            protocol={editingProvider.protocol}
            onChange={(models) => {
              updateProvider(editingProvider.id, (provider) => ({
                ...provider,
                models: models.map((model) => ({
                  ...model,
                  protocol: editingProvider.protocol,
                  source: 'manual' as const,
                })),
              }))
            }}
          />
        </Modal>
      ) : null}
    </div>
  )
}

const ProviderCard = ({
  provider,
  autoFocusKey,
  onEditModels,
  onFetchModels,
}: {
  provider: Provider
  autoFocusKey: boolean
  onEditModels: () => void
  onFetchModels: () => void
}) => {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const isBuiltin = provider.source === 'builtin'
  const isCatalog = provider.source === 'catalog'

  return (
    <div className={styles.providerCard}>
      <div className={styles.providerHead}>
        <div className={styles.providerTitleRow}>
          <span className={styles.providerName}>{provider.name}</span>
        </div>
        <div className={styles.providerActions}>
          {isCatalog ? (
            <button type="button" className={styles.linkButton} onClick={onFetchModels}>
              {t('providerFetchModels')}
            </button>
          ) : null}
          {provider.source === 'manual' ? (
            <button type="button" className={styles.linkButton} onClick={onEditModels}>
              {t('providerEditModels')}
            </button>
          ) : null}
          {isBuiltin ? null : (
            <button
              type="button"
              className={clsx(styles.iconButton, styles.iconButtonDanger)}
              title={t('providerDelete')}
              aria-label={t('providerDelete', { name: provider.name })}
              onClick={() => setConfirming(true)}
            >
              <IconTrashOutline16 />
            </button>
          )}
        </div>
      </div>
      <div className={styles.providerMeta}>
        <span className={styles.providerUrl}>{provider.baseUrl || t('providerNoBaseUrl')}</span>
        <span>{t('providerModelsCount', { count: provider.models.length })}</span>
      </div>
      <ApiKeyField provider={provider} autoFocus={autoFocusKey} />
      {isCatalog ? (
        <div className={styles.providerModelList}>
          {provider.models.length === 0 ? (
            <div className={styles.providerEmpty}>{t('providerNoModels')}</div>
          ) : (
            provider.models.map((model) => (
              <div key={model.id} className={styles.providerModelRow}>
                <span className={styles.providerModelName}>{model.name}</span>
                <button
                  type="button"
                  className={clsx(styles.iconButton, styles.iconButtonDanger)}
                  title={t('providerRemoveModel')}
                  aria-label={`${t('providerRemoveModel')} ${model.name}`}
                  onClick={() =>
                    setProviderModels(
                      provider.id,
                      provider.models.filter((item) => item.id !== model.id)
                    )
                  }
                >
                  <IconTrashOutline16 />
                </button>
              </div>
            ))
          )}
        </div>
      ) : null}
      {confirming ? (
        <Modal
          title={t('providerDeleteTitle')}
          className={styles.providerConfirm}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button variant="outlined" onClick={() => setConfirming(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  removeProvider(provider.id)
                  setConfirming(false)
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('providerDeleteDescription', { name: provider.name })}
        </Modal>
      ) : null}
    </div>
  )
}

const AddProviderDialog = ({ onClose }: { onClose: () => void }) => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const catalog = useCatalog((state) => state)
  const [tab, setTab] = useState<'catalog' | 'manual'>('catalog')
  return (
    <Modal
      title={t('providerAddTitle')}
      className={styles.providerDialog}
      mainClassName={styles.providerDialogMain}
      onClose={onClose}
      closable
    >
      <div role="tablist" className={styles.providerTabs}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'catalog'}
          className={clsx(styles.providerTab, tab === 'catalog' && styles.providerTabActive)}
          onClick={() => setTab('catalog')}
        >
          {t('providerAddCatalog')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'manual'}
          className={clsx(styles.providerTab, tab === 'manual' && styles.providerTabActive)}
          onClick={() => setTab('manual')}
        >
          {t('providerAddManual')}
        </button>
      </div>
      {tab === 'catalog' ? (
        <CatalogPicker
          added={new Set(providers.map((provider) => provider.id))}
          catalog={catalog}
          onAdded={onClose}
        />
      ) : (
        <ManualProviderForm onCreated={onClose} />
      )}
    </Modal>
  )
}

const CatalogPicker = ({
  added,
  catalog,
  onAdded,
}: {
  added: ReadonlySet<string>
  catalog: ReturnType<typeof useCatalog.getState>
  onAdded: () => void
}) => {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    if (catalog.providers.length === 0) {
      void refreshCatalogManifest().catch(() => {})
    }
  }, [catalog.providers.length])
  const filtered = catalog.providers.filter(
    (provider) =>
      !added.has(provider.id) &&
      (query.trim() === '' ||
        provider.name.toLowerCase().includes(query.trim().toLowerCase()) ||
        provider.id.toLowerCase().includes(query.trim().toLowerCase()))
  )

  const add = async (id: string) => {
    setBusy(id)
    setFailure(null)
    try {
      const models = await loadProviderCatalog(id, true)
      // 供应商先以空模型列表加入，模型由用户从目录中勾选。
      addProvider({ ...providerFromCatalog(id, models), models: [] })
      onAdded()
    } catch (error) {
      setFailure(
        t('providerCatalogUnsupported', {
          message: error instanceof Error ? error.message : String(error),
        })
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={styles.catalogPicker}>
      <div className={styles.catalogToolbar}>
        <input
          className={styles.input}
          type="search"
          value={query}
          placeholder={t('providerCatalogSearch')}
          aria-label={t('providerCatalogSearch')}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className={styles.linkButton}
          onClick={() => void refreshCatalogManifest().catch(() => {})}
        >
          {t('providerCatalogRefresh')}
        </button>
      </div>
      <div className={styles.catalogStatus}>
        {catalog.status === 'loading' || catalog.status === 'idle'
          ? t('providerCatalogLoading')
          : catalog.generatedAt
            ? t('providerCatalogUpdatedAt', {
                time: new Date(catalog.generatedAt).toLocaleString(),
              })
            : catalog.error
              ? t('providerCatalogLoadFailed')
              : null}
      </div>
      {failure ? <p className={styles.error}>{failure}</p> : null}
      <div className={styles.catalogList}>
        {filtered.length === 0 ? (
          <div className={styles.catalogEmpty}>{t('providerCatalogEmpty')}</div>
        ) : (
          filtered.map((provider) => (
            <button
              key={provider.id}
              type="button"
              className={styles.catalogRow}
              disabled={busy !== null}
              onClick={() => void add(provider.id)}
            >
              <span className={styles.catalogRowCopy}>
                <span className={styles.catalogRowName}>{provider.name}</span>
              </span>
              <span className={styles.catalogRowAction}>
                {busy === provider.id ? t('providerCatalogAdding') : t('providerAddAction')}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  )
}
const ModelCandidatePicker = ({
  title,
  description,
  load,
  initialIds,
  onAdopt,
  onClose,
}: {
  title: string
  description: string
  load: () => Promise<ProviderModel[]>
  initialIds: readonly string[]
  onAdopt: (chosen: ProviderModel[], all: ProviderModel[]) => void
  onClose: () => void
}) => {
  const t = useTranslate()
  const [models, setModels] = useState<ProviderModel[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(initialIds))
  const initialRef = useRef(initialIds)
  initialRef.current = initialIds
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let active = true
    setModels(null)
    setFailed(false)
    setPicked(new Set(initialRef.current))
    void loadRef
      .current()
      .then((found) => {
        if (active) {
          setModels(found)
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
        }
      })
    return () => {
      active = false
    }
  }, [reload])

  const normalized = query.trim().toLowerCase()
  const visible = (models ?? []).filter(
    (model) =>
      normalized.length === 0 ||
      model.name.toLowerCase().includes(normalized) ||
      model.id.toLowerCase().includes(normalized)
  )
  const allVisiblePicked =
    visible.length > 0 && visible.every((model) => picked.has(model.id))

  const toggle = (id: string) => {
    setPicked((current) => {
      const next = new Set(current)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })
  }

  const toggleVisible = () => {
    setPicked((current) => {
      const next = new Set(current)
      for (const model of visible) {
        if (allVisiblePicked) {
          next.delete(model.id)
        } else {
          next.add(model.id)
        }
      }
      return next
    })
  }

  const adopt = () => {
    const found = models ?? []
    onAdopt(
      found.filter((model) => picked.has(model.id)),
      found
    )
    onClose()
  }

  return (
    <Modal
      title={title}
      className={styles.providerDialog}
      mainClassName={styles.providerDialogMain}
      onClose={onClose}
      closable
      footer={
        <>
          <Button variant="outlined" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="outlined"
            disabled={picked.size === 0}
            title={picked.size === 0 ? t('providerFetchKeepOne') : undefined}
            onClick={adopt}
          >
            {t('providerFetchAdopt')}
          </Button>
        </>
      }
    >
      <div className={styles.catalogPicker}>
        <p className={styles.catalogDescription}>{description}</p>
        <div className={styles.candidateToolbar}>
          <input
            className={styles.input}
            type="search"
            value={query}
            placeholder={t('providerFetchSearch')}
            aria-label={t('providerFetchSearch')}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className={styles.linkButton}
            disabled={visible.length === 0}
            onClick={toggleVisible}
          >
            {t(allVisiblePicked ? 'providerFetchDeselectAll' : 'providerFetchSelectAll')}
          </button>
        </div>
        {models === null && !failed ? (
          <div className={styles.catalogStatus}>{t('providerFetching')}</div>
        ) : failed ? (
          <div className={styles.catalogStatus}>
            {t('providerModelLoadFailed')}{' '}
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => setReload((value) => value + 1)}
            >
              {t('retry')}
            </button>
          </div>
        ) : (models ?? []).length === 0 ? (
          <div className={styles.catalogEmpty}>{t('providerFetchEmpty')}</div>
        ) : visible.length === 0 ? (
          <div className={styles.catalogEmpty}>{t('providerFetchNoMatches')}</div>
        ) : (
          <ul className={styles.candidateList}>
            {visible.map((model) => (
              <li key={model.id}>
                <label className={styles.candidateRow}>
                  <input
                    type="checkbox"
                    checked={picked.has(model.id)}
                    onChange={() => toggle(model.id)}
                  />
                  <span className={styles.candidateName}>{model.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

const CatalogModelPicker = ({
  provider,
  onClose,
}: {
  provider: Provider
  onClose: () => void
}) => {
  const t = useTranslate()
  const load = useCallback(
    () => loadProviderCatalog(provider.id, true),
    [provider.id]
  )
  return (
    <ModelCandidatePicker
      title={t('providerFetchTitle')}
      description={t('providerFetchDescription')}
      load={load}
      initialIds={provider.models.map((model) => model.id)}
      onAdopt={(chosen, all) => {
        const catalogById = new Map(all.map((model) => [model.id, model]))
        // 目录里没有列出的已配置模型保留；列表中的模型按勾选结果更新。
        const kept = provider.models.filter((model) => !catalogById.has(model.id))
        const chosenById = new Map(chosen.map((model) => [model.id, model]))
        const existing = provider.models.flatMap((model) => {
          const next = chosenById.get(model.id)
          return next ? [next] : []
        })
        const existingIds = new Set(provider.models.map((model) => model.id))
        const added = chosen.filter((model) => !existingIds.has(model.id))
        setProviderModels(provider.id, [...kept, ...existing, ...added])
      }}
      onClose={onClose}
    />
  )
}

const emptyModel = (protocol: Provider['protocol']): ProviderModel => ({
  id: '',
  name: '',
  protocol,
  capabilities: { ...MANUAL_CAPABILITIES },
  source: 'manual',
})

const ManualProviderForm = ({ onCreated }: { onCreated: () => void }) => {
  const t = useTranslate()
  const providers = useSettings((state) => state.providers)
  const [route, setRoute] = useState('')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const protocol = 'openai-completions' as const
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<ProviderModel[]>([emptyModel(protocol)])
  const [picking, setPicking] = useState(false)

  const normalizedRoute = route.trim()
  const routeTaken = providers.some((provider) => provider.id === normalizedRoute)
  const routeInvalid = normalizedRoute.length > 0 && !isProviderId(normalizedRoute)
  const urlInvalid = baseUrl.length > 0 && !/^https?:\/\//.test(baseUrl.trim())
  const keyReady = apiKey.trim().length > 0
  const ready =
    normalizedRoute.length > 0 &&
    !routeInvalid &&
    !routeTaken &&
    baseUrl.trim().length > 0 &&
    !urlInvalid &&
    keyReady &&
    models.length > 0 &&
    models.every((model) => model.id.trim().length > 0)

  const loadRemoteModels = useCallback(async (): Promise<ProviderModel[]> => {
    const found = await fetchAvailableModels(baseUrl.trim(), protocol, apiKey.trim())
    return found.map((model) => ({
      id: model.id,
      name: model.name,
      protocol,
      capabilities: { ...MANUAL_CAPABILITIES },
      source: 'manual',
    }))
  }, [apiKey, baseUrl, protocol])

  const create = () => {
    if (!ready) {
      return
    }
    const id = normalizedRoute
    addProvider({
      id,
      // 未填写显示名称时，目录中的名称就是供应商代号。
      name: name.trim() || id,
      baseUrl: baseUrl.trim(),
      protocol,
      apiKey: apiKey.trim(),
      requiresKey: true,
      source: 'manual',
      models: models.map((model) => ({
        ...model,
        id: model.id.trim(),
        name: model.name.trim() || model.id.trim(),
        protocol,
        source: 'manual',
      })),
    })
    onCreated()
  }

  return (
    <div className={styles.manualForm}>
      <div className={styles.formGrid}>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{t('providerId')}</span>
          <input
            className={styles.input}
            value={route}
            placeholder="my-provider"
            aria-label={t('providerId')}
            onChange={(event) => setRoute(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{t('providerName')}</span>
          <input
            className={styles.input}
            value={name}
            placeholder={
              normalizedRoute.length === 0
                ? t('providerNamePlaceholder')
                : normalizedRoute
            }
            aria-label={t('providerName')}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className={styles.field}>
          <span className={styles.fieldLabel}>{t('providerBaseUrl')}</span>
          <input
            className={styles.input}
            value={baseUrl}
            placeholder={t('providerBaseUrlPlaceholder')}
            aria-label={t('providerBaseUrl')}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </label>
        <label className={clsx(styles.field, styles.fieldWide)}>
          <span className={styles.fieldLabel}>{t('providerApiKeyLabel')}</span>
          <input
            className={styles.input}
            type="password"
            value={apiKey}
            placeholder={t('providerApiKeyPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            aria-label={t('providerApiKeyLabel')}
            onChange={(event) => setApiKey(event.target.value)}
          />
        </label>
      </div>
      {routeInvalid || routeTaken ? (
        <p className={styles.error}>{t(routeInvalid ? 'providerIdInvalid' : 'providerIdTaken')}</p>
      ) : null}
      {urlInvalid ? <p className={styles.error}>{t('providerBaseUrlInvalid')}</p> : null}
      <div className={styles.manualModelsHead}>
        <span className={styles.fieldLabel}>{t('providerModels')}</span>
        <div className={styles.manualModelsActions}>
          <button
            type="button"
            className={styles.linkButton}
            disabled={!keyReady || baseUrl.trim().length === 0 || urlInvalid}
            onClick={() => setPicking(true)}
          >
            {t('providerFetchModels')}
          </button>
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => setModels((current) => [...current, emptyModel(protocol)])}
          >
            <IconPlusOutline16 />
            {t('providerAddModel')}
          </button>
        </div>
      </div>
      <ProviderModelsEditor models={models} protocol={protocol} onChange={setModels} />
      {picking ? (
        <ModelCandidatePicker
          title={t('providerFetchTitle')}
          description={t('providerFetchDescription')}
          load={loadRemoteModels}
          initialIds={models.map((model) => model.id).filter((id) => id.length > 0)}
          onAdopt={(chosen) => setModels(chosen)}
          onClose={() => setPicking(false)}
        />
      ) : null}
      <div className={styles.manualFooter}>
        <Button variant="outlined" onClick={onCreated}>
          {t('cancel')}
        </Button>
        <Button variant="primary" disabled={!ready} onClick={create}>
          {t('providerCreate')}
        </Button>
      </div>
    </div>
  )
}

const TokenLimitInput = ({
  value,
  onChange,
  label,
}: {
  value: number | undefined
  onChange: (value: number | undefined) => void
  label: string
}) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      className={styles.input}
      inputMode="text"
      value={draft ?? formatTokenCount(value)}
      placeholder="128K / 1M"
      aria-label={label}
      onChange={(event) => {
        const text = event.target.value
        setDraft(text)
        const parsed = parseTokenCount(text)
        if (parsed !== null) {
          onChange(parsed)
        }
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

export const ProviderModelsEditor = ({
  models,
  protocol,
  onChange,
}: {
  models: ProviderModel[]
  protocol: Provider['protocol']
  onChange: (models: ProviderModel[]) => void
}) => {
  const t = useTranslate()
  const update = (index: number, next: Partial<ProviderModel>) =>
    onChange(models.map((model, at) => (at === index ? { ...model, ...next } : model)))
  const toggle = (index: number, key: keyof ModelCapabilities) =>
    update(index, {
      capabilities: {
        ...models[index].capabilities,
        [key]: !models[index].capabilities[key],
      },
    })
  const trimId = (index: number) => {
    const model = models[index]
    const id = model.id.trim()
    update(index, {
      id,
      ...(model.name.trim() ? {} : { name: id }),
    })
  }
  const trimName = (index: number) => {
    const model = models[index]
    update(index, { name: model.name.trim() || model.id.trim() })
  }
  const toggleLevel = (index: number, level: ThinkingLevel | 'off') => {
    const current = models[index].thinkingLevelMap ?? {}
    const entries = Object.entries(current).filter(([key]) => key !== level)
    // 勾选 off 时显式发送 none；不勾选则不追加字段。
    const next =
      current[level] === undefined
        ? { ...Object.fromEntries(entries), [level]: level === 'off' ? 'none' : level }
        : Object.fromEntries(entries)
    const thinkingLevelMap = Object.keys(next).length === 0 ? undefined : (next as ThinkingLevelMap)
    update(index, { thinkingLevelMap })
  }

  return (
    <div className={styles.modelEditor}>
      {models.map((model, index) => (
        <div className={styles.modelEditorRow} key={index}>
          <div className={styles.modelEditorHead}>
            <input
              className={styles.input}
              value={model.id}
              placeholder={t('providerModelId')}
              aria-label={`${t('providerModelId')} ${index + 1}`}
              onChange={(event) => update(index, { id: event.target.value })}
              onBlur={() => trimId(index)}
            />
            <input
              className={styles.input}
              value={model.name}
              placeholder={t('providerModelName')}
              aria-label={`${t('providerModelName')} ${index + 1}`}
              onChange={(event) => update(index, { name: event.target.value })}
              onBlur={() => trimName(index)}
            />
            <button
              type="button"
              className={clsx(styles.iconButton, styles.iconButtonDanger)}
              title={t('providerRemoveModel')}
              aria-label={t('providerRemoveModel')}
              disabled={models.length === 1}
              onClick={() => onChange(models.filter((_, at) => at !== index))}
            >
              <IconTrashOutline16 />
            </button>
          </div>
          <details className={styles.modelAdvanced}>
            <summary>{t('providerModelAdvanced')}</summary>
            <div className={styles.modelFields}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>{t('providerModelMaxTokens')}</span>
                <TokenLimitInput
                  value={model.maxTokens}
                  label={`${t('providerModelMaxTokens')} ${index + 1}`}
                  onChange={(maxTokens) => update(index, { maxTokens })}
                />
              </label>
            </div>
            <div className={styles.capabilityGrid}>
              {CAPABILITIES.map((item) => (
                <label className={styles.capability} key={item.key}>
                  <input
                    type="checkbox"
                    checked={model.capabilities[item.key]}
                    onChange={() => toggle(index, item.key)}
                  />
                  {t(item.label)}
                </label>
              ))}
            </div>
            {model.capabilities.thinking ? (
              <div className={styles.thinkingLevels}>
                <span className={styles.fieldLabel}>{t('thinkingLevels')}</span>
                <div className={styles.capabilityGrid}>
                  {THINKING_LEVEL_OPTIONS.map((level) => (
                    <label className={styles.capability} key={level}>
                      <input
                        type="checkbox"
                        checked={model.thinkingLevelMap?.[level] !== undefined}
                        onChange={() => toggleLevel(index, level)}
                      />
                      {level}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </details>
          {!model.id.trim() ? <p className={styles.error}>{t('providerModelIdRequired')}</p> : null}
        </div>
      ))}
      <button
        type="button"
        className={styles.addModelButton}
        onClick={() => onChange([...models, emptyModel(protocol)])}
      >
        <IconPlusOutline16 />
        {t('providerAddModel')}
      </button>
    </div>
  )
}
