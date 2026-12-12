import type { ComponentType } from 'react'
import type { TranslationKey } from '../../i18n/index.js'
import { renderSvg } from '../../services/markdown/svg.js'
import { copySvgImage } from '../../utils/clipboard.js'
import { HtmlPreview } from './HtmlPreview.js'
import { MermaidDiagram } from './MermaidDiagram.js'
import { SvgDiagram } from './SvgDiagram.js'

/** 代码块预览：页签文案、预览组件，以及可选的图形复制实现。 */
export interface CodeBlockPreview {
  previewLabel: TranslationKey
  codeLabel: TranslationKey
  switchLabel: TranslationKey
  /** 预览支持重新加载时，在标题栏和展开层显示刷新入口。 */
  refreshable?: boolean
  /** 预览支持逐块信任时，在标题栏显示信任入口。 */
  trustable?: boolean
  component: ComponentType<{
    code: string
    loading: boolean
    closed?: boolean
    expanded: boolean
    trusted?: boolean
    onToggleExpand: () => void
    onReadyChange: (ready: boolean) => void
    onRefreshReady?: (refresh: (() => void) | null) => void
  }>
  copy?: (code: string) => Promise<boolean>
}

/** 代码块语言名（小写）→ 预览；未登记的语言只显示代码。 */
export const CODE_BLOCK_PREVIEWS: Record<string, CodeBlockPreview> = {
  mermaid: {
    previewLabel: 'mermaidDiagram',
    codeLabel: 'mermaidCode',
    switchLabel: 'mermaidSwitchLabel',
    component: MermaidDiagram,
  },
  svg: {
    previewLabel: 'svgDiagram',
    codeLabel: 'svgCode',
    switchLabel: 'svgSwitchLabel',
    component: SvgDiagram,
    // 复制解析出的图形而非源码，解析失败按复制失败处理。
    copy: (code) => {
      const svg = renderSvg(code)
      return svg ? copySvgImage(svg) : Promise.resolve(false)
    },
  },
  html: {
    previewLabel: 'htmlPreview',
    codeLabel: 'htmlCode',
    switchLabel: 'htmlSwitchLabel',
    component: HtmlPreview,
    refreshable: true,
    trustable: true,
  },
}
