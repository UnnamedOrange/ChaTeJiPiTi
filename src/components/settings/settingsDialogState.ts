import { create } from 'zustand'
import { findModel } from '../../services/providers.js'
import { getDeepSeekApiKey, useSettings } from '../../services/settings.js'

/** 设置弹窗的分组：通用设置 / 模型与供应商 / 数据管理 */
export type SettingsSection = 'general' | 'models' | 'data'

/** 设置弹窗：侧边栏底部、没有 API Key 时的操作与 401 提示都可以打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

/** 没有 DeepSeek 官方 API Key 时打开设置并选中「模型与供应商」，返回是否已有 Key */
export const ensureDeepSeekApiKey = () => {
  if (getDeepSeekApiKey()) {
    return true
  }
  openSettings('models')
  return false
}

/** 页面启动时只在所有凭据都为空时打开设置；已有任意 Key 不打断使用。 */
export const ensureAnyApiKey = () => {
  const { providers } = useSettings.getState()
  if (providers.some((provider) => !provider.requiresKey || Boolean(provider.apiKey))) {
    return true
  }
  openSettings('models')
  return false
}

/** 没有当前模型所需 API Key 时打开设置并选中「模型与供应商」，返回是否已有 Key */
export const ensureApiKey = () => {
  const { providers, selection } = useSettings.getState()
  const selected = findModel(providers, selection)
  if (!selected) {
    openSettings('models')
    return false
  }
  if (!selected.provider.requiresKey || selected.provider.apiKey) {
    return true
  }
  openSettings('models')
  return false
}
