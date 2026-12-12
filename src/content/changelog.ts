/**
 * 应用更新日志，发版时在数组最前面追加一条最新日期。
 * changes 只支持 `**文字**` 这一种加粗格式，不要写其他 Markdown。
 * 弹窗按最新日期与本地已读日期判断是否有新内容。
 */
export type ChangelogRelease = {
  /** 发布日期，格式为 YYYY-MM-DD */
  date: string
  changes: { zh: string; en: string }[]
}

export const CHANGELOG: readonly ChangelogRelease[] = [
  {
    date: '2026-12-12',
    changes: [
      {
        zh: '**新增交互式 HTML 预览**：html 代码块在围栏闭合后自动渲染，可在预览与代码之间切换，展开后占满当前页面，右上角只保留退出按钮。',
        en: '**Interactive HTML previews**: html code blocks render automatically once the fence closes, with preview and code tabs; expanding fills the page and leaves only the exit button in the top-right corner.',
      },
      {
        zh: '**图表支持页面内展开**：SVG 与 Mermaid 图表可以从代码块标题栏展开，Esc 或右上角按钮收起。',
        en: '**In-page diagram expansion**: SVG and Mermaid diagrams expand from the code block banner and collapse with Esc or the top-right button.',
      },
      {
        zh: '**改进标题认证逻辑**：对话标题更准确，手动改过的标题不会被覆盖。',
        en: '**Improved title validation**: Chat titles are more accurate, and titles you rename manually are preserved.',
      },
      {
        zh: '**思考强度与 DeepSeek Harness 对齐**：思考强度支持更多档位，可以按模型选择。',
        en: '**Thinking effort aligned with the DeepSeek Harness**: More effort levels are available, and you can choose them per model.',
      },
      {
        zh: '**改进计费展示**：费用明细更清楚，搜索、网页抓取和标题请求分开显示。',
        en: '**Improved cost details**: Cost breakdowns are clearer, with search, fetch, and title requests shown separately.',
      },
      {
        zh: '**增加更新日志**：就是你现在看到的这个窗口。',
        en: '**Changelog**: This is the window you are seeing right now.',
      },
      {
        zh: '**修复菜单乱飞**：鼠标移出触发按钮后，对话操作菜单不再跳到屏幕角落。',
        en: '**Fixed menu jumping**: Chat action menus no longer jump to the corner of the screen after the pointer leaves the trigger.',
      },
    ],
  },
]
