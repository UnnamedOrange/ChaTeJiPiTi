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
        zh: '**思考结束后自动收起**：默认折叠思考过程。',
        en: '**Thinking collapses when finished**: The thinking process is collapsed by default.',
      },
      {
        zh: '**重试菜单更清楚**：菜单顶部会写明这条回答使用的模型，点一下就能按原来的模型和思考强度重新生成。',
        en: '**A clearer retry menu**: The top of the menu now names the model used for the answer, so one click retries with the same model and thinking effort.',
      },
      {
        zh: '**重试时可以切换联网搜索**：回答当时联网搜索过就显示“不联网搜索重试”，否则显示“联网搜索重试”；选择后，输入框下方的联网开关会同步更新。',
        en: '**Switch web search when retrying**: If the answer used web search, the menu offers “Retry without web search”; otherwise it offers “Retry with web search”. The search switch below the message box updates to match.',
      },
      {
        zh: '**新增交互式 HTML 预览**：HTML 代码块生成完毕后会自动显示预览，可以在预览和代码之间切换；展开后铺满页面，右上角只保留退出按钮。',
        en: '**Interactive HTML previews**: HTML code blocks show a preview automatically once they finish generating, with preview and code tabs; expanding fills the page and leaves only the exit button in the top-right corner.',
      },
      {
        zh: '**图表支持页面内展开**：SVG 和 Mermaid 图表可以从代码块标题栏展开，按 Esc 或点击右上角按钮收起。',
        en: '**In-page diagram expansion**: SVG and Mermaid diagrams expand from the code block banner and collapse with Esc or the top-right button.',
      },
      {
        zh: '**改进标题生成**：对话标题更准确，手动改过的标题不会再被覆盖。',
        en: '**Improved title generation**: Chat titles are more accurate, and titles you rename manually are preserved.',
      },
      {
        zh: '**思考强度档位更丰富**：支持思考的模型可以选择更多档位的思考强度。',
        en: '**More thinking effort levels**: Models that support thinking now offer more effort levels to choose from.',
      },
      {
        zh: '**改进计费展示**：费用明细更清楚，搜索、网页抓取和标题请求分开显示。',
        en: '**Improved cost details**: Cost breakdowns are clearer, with search, fetch, and title requests shown separately.',
      },
      {
        zh: '**新增更新日志**：就是你现在看到的这个窗口。',
        en: '**Changelog**: This is the window you are seeing right now.',
      },
      {
        zh: '**修复对话操作菜单错位**：鼠标移开后，对话操作菜单会停在原处，不再跳到屏幕角落。',
        en: '**Fixed misplaced chat action menus**: Chat action menus now stay in place when the pointer moves away instead of jumping to the corner of the screen.',
      },
    ],
  },
]
