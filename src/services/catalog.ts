import { create } from 'zustand'
import {
  CATALOG_DATA_ORIGIN,
  catalogModels,
  providerDisplayName,
  type CatalogProvider,
  type ProviderModel,
} from './providers.js'
import { setProviderModels, useSettings } from './settings.js'

const MANIFEST_CACHE_KEY = 'chat-demo:catalog-manifest'
const PROVIDER_CACHE_PREFIX = 'chat-demo:catalog-provider-all:'

type CatalogState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  providers: CatalogProvider[]
  generatedAt: string | null
  /** 使用缓存且远端刷新失败时置为 true。 */
  stale: boolean
  error: string | null
}

export const useCatalog = create<CatalogState>(() => ({
  status: 'idle',
  providers: [],
  generatedAt: null,
  stale: false,
  error: null,
}))

const readCache = <T>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

const writeCache = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 目录缓存只是离线兜底，空间不足时继续使用内存中的数据
  }
}

const fetchJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`)
  }
  return response.json()
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseManifest = (
  raw: unknown
): { providers: CatalogProvider[]; generatedAt: string | null } => {
  if (!isRecord(raw) || !isRecord(raw.files)) {
    throw new Error('invalid catalog manifest')
  }
  const providers = Object.keys(raw.files)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .filter((id) => id !== 'faux')
    .map((id) => ({ id, name: providerDisplayName(id) }))
  if (providers.length === 0) {
    throw new Error('empty catalog manifest')
  }
  return {
    providers,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : null,
  }
}

type CachedManifest = { providers: CatalogProvider[]; generatedAt: string | null }

const cachedManifest = readCache<CachedManifest>(MANIFEST_CACHE_KEY)
if (cachedManifest) {
  useCatalog.setState({
    status: 'ready',
    providers: cachedManifest.providers,
    generatedAt: cachedManifest.generatedAt,
    stale: true,
  })
}

let manifestInflight: Promise<CatalogProvider[]> | undefined
const providerInflight = new Map<string, Promise<ProviderModel[]>>()

/** 拉取供应商清单；并发调用共享同一个请求。 */
export const refreshCatalogManifest = (): Promise<CatalogProvider[]> => {
  if (manifestInflight) {
    return manifestInflight
  }
  useCatalog.setState((state) => ({
    status: state.providers.length > 0 ? 'ready' : 'loading',
    error: null,
  }))
  manifestInflight = (async () => {
    try {
      const raw = await fetchJson(`${CATALOG_DATA_ORIGIN}/.manifest.json`)
      const manifest = parseManifest(raw)
      writeCache(MANIFEST_CACHE_KEY, manifest)
      useCatalog.setState({
        status: 'ready',
        providers: manifest.providers,
        generatedAt: manifest.generatedAt,
        stale: false,
        error: null,
      })
      return manifest.providers
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const hasCache = useCatalog.getState().providers.length > 0
      useCatalog.setState({
        status: hasCache ? 'ready' : 'error',
        stale: hasCache,
        error: message,
      })
      if (hasCache) {
        return useCatalog.getState().providers
      }
      throw error
    } finally {
      manifestInflight = undefined
    }
  })()
  return manifestInflight
}

/** 读取一个开源供应商的模型目录；优先远端，失败时回退到本地缓存。 */
export const loadProviderCatalog = async (
  providerId: string,
  force = false
): Promise<ProviderModel[]> => {
  const existing = providerInflight.get(providerId)
  if (existing && !force) {
    return existing
  }
  const cacheKey = `${PROVIDER_CACHE_PREFIX}${providerId}`
  if (!force) {
    const cached = readCache<ProviderModel[]>(cacheKey)
    if (cached) {
      return cached
    }
  }
  const request = (async () => {
    try {
      const raw = await fetchJson(`${CATALOG_DATA_ORIGIN}/${encodeURIComponent(providerId)}.json`)
      const models = catalogModels(raw)
      if (models.length === 0) {
        throw new Error('该供应商没有本应用支持的对话模型')
      }
      writeCache(cacheKey, models)
      return models
    } catch (error) {
      const cached = readCache<ProviderModel[]>(cacheKey)
      if (cached) {
        return cached
      }
      throw error
    }
  })().finally(() => {
    providerInflight.delete(providerId)
  })
  providerInflight.set(providerId, request)
  return request
}

/** 刷新已添加的开源供应商模型，保留用户填写的 Key 与其他供应商。 */
/** 刷新一个目录供应商已添加的模型信息；不会把目录里未添加的模型重新塞回来。 */
export const refreshProviderModels = async (providerId: string): Promise<void> => {
  const provider = useSettings
    .getState()
    .providers.find((item) => item.id === providerId && item.source === 'catalog')
  if (!provider || provider.models.length === 0) {
    return
  }
  const catalog = await loadProviderCatalog(providerId, true)
  const byId = new Map(catalog.map((model) => [model.id, model]))
  const models = provider.models.map((model) => byId.get(model.id) ?? model)
  setProviderModels(providerId, models)
}

/** 刷新已添加的开源供应商模型信息，保留每个供应商当前添加的模型集合。 */
export const refreshConfiguredProviders = async (): Promise<void> => {
  const providers = useSettings
    .getState()
    .providers.filter((provider) => provider.source === 'catalog')
  for (const provider of providers) {
    try {
      await refreshProviderModels(provider.id)
    } catch {
      // 单个供应商失败不阻塞其余目录；卡片上保留原模型列表
    }
  }
}

let initialized = false

/** 应用启动时读取缓存并后台刷新清单与已添加供应商，保证目录持续接近上游最新。 */
export const initCatalog = (): void => {
  if (initialized) {
    return
  }
  initialized = true
  void refreshCatalogManifest()
    .then(() => refreshConfiguredProviders())
    .catch(() => {})
}
