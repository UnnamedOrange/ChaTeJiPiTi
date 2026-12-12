/** 宿主页面据此识别预览 iframe 发来的高度消息。 */
export const HTML_PREVIEW_MESSAGE_SOURCE = 'chat-demo-html-preview'

/** 未信任的预览：只允许执行脚本，与宿主页面保持不同源，外部资源因此无法复用浏览器缓存。 */
export const HTML_PREVIEW_SANDBOX = 'allow-scripts'

/** 用户逐块确认信任后使用：与宿主页面同源，外部资源可使用浏览器缓存；生成的 HTML 也因此能访问应用数据。 */
export const HTML_PREVIEW_TRUSTED_SANDBOX = 'allow-scripts allow-same-origin'

/** 显式拒绝敏感能力与全屏，预览页不能向用户索取授权。 */
export const HTML_PREVIEW_ALLOW =
  "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'; fullscreen 'none'"

/** 预览文档的 CSP：允许内联与 HTTPS 外部资源，供 CDN 上的 3D 库和素材使用；表单、嵌套框架与插件仍然禁止。 */
const CSP =
  "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'; worker-src blob: https:"

/** 基础样式全部包在 :where() 里保持零优先级，用户样式总能覆盖。 */
const baseStyle = (dark: boolean) => `:where(html) {
  color-scheme: ${dark ? 'dark' : 'light'};
}

:where(body) {
  margin: 0;
  background: Canvas;
  color: CanvasText;
  font-family:
    system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell,
    'Open Sans', 'Helvetica Neue', sans-serif;
  overflow-wrap: break-word;
}

:where(a) {
  color: LinkText;
}

:where(pre, code, kbd, samp) {
  font-family:
    Menlo, Monaco, Consolas, 'Cascadia Mono', 'Ubuntu Mono', 'DejaVu Sans Mono',
    'Liberation Mono', 'JetBrains Mono', 'Fira Code', Cousine, 'Roboto Mono', 'Courier New',
    Courier, monospace;
}
`

/** 预览脚本：上报内容高度、转发 Esc；页面自己处理不了的链接和表单才兜底阻止 iframe 导航走。 */
const previewScript = `(() => {
  const source = ${JSON.stringify(HTML_PREVIEW_MESSAGE_SOURCE)}
  let lastHeight = -1
  let frame = 0

  const report = () => {
    frame = 0
    // body 才是内容高度；documentElement 至少等于 iframe 视口，会把短内容锁在初始高度。
    const body = document.body
    const height = Math.ceil(Math.max(body.scrollHeight, body.offsetHeight))
    if (height === lastHeight) {
      return
    }
    lastHeight = height
    window.parent.postMessage({ source, type: 'resize', height }, '*')
  }

  const schedule = () => {
    if (frame === 0) {
      frame = requestAnimationFrame(report)
    }
  }

  const observer = new ResizeObserver(schedule)
  observer.observe(document.body)
  addEventListener('load', schedule)
  addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        window.parent.postMessage({ source, type: 'escape' }, '*')
      }
    },
    true
  )
  // 页面自己的路由先在冒泡阶段处理点击；没人阻止默认行为时再兜底。
  const stopNavigation = (event) => {
    if (event.defaultPrevented) {
      return
    }
    const anchor = event
      .composedPath()
      .find((node) => node instanceof HTMLAnchorElement && node.hasAttribute('href'))
    if (!anchor) {
      return
    }
    const href = anchor.getAttribute('href')
    event.preventDefault()
    if (href && href.startsWith('#')) {
      // srcdoc 的片段链接按父页面 URL 解析，直接放行会把 iframe 导航走；
      // 写回当前文档的 hash，:target 与 hashchange 才能生效。
      location.hash = href
    }
  }
  addEventListener('click', stopNavigation)
  // 表单同样等页面的 submit 处理器先跑；没人处理时再兜底阻止提交。
  addEventListener('submit', (event) => {
    if (!event.defaultPrevented) {
      event.preventDefault()
    }
  })
  schedule()
})()
`

/** 解析 HTML 源码并注入 CSP、基础样式与预览脚本，无法预览时返回 null。 */
export const renderHtml = (code: string, dark: boolean): string | null => {
  if (!code.trim()) {
    return null
  }

  try {
    const doc = new DOMParser().parseFromString(code, 'text/html')
    // frameset 文档没有 body，无法承载预览脚本。
    if (!doc.body) {
      return null
    }

    // 自动刷新与 base 会干扰预览，移除它们不是安全消毒，脚本和普通样式保留。
    for (const element of doc.querySelectorAll('base, meta[http-equiv="refresh" i]')) {
      element.remove()
    }

    // 两个节点按顺序插到 head 最前面：CSP 第一，基础样式第二，用户 head 内容随后。
    const csp = doc.createElement('meta')
    csp.setAttribute('http-equiv', 'Content-Security-Policy')
    csp.setAttribute('content', CSP)
    const style = doc.createElement('style')
    style.textContent = baseStyle(dark)
    doc.head.prepend(csp, style)

    const script = doc.createElement('script')
    script.textContent = previewScript
    doc.body.append(script)

    return `<!doctype html>${doc.documentElement.outerHTML}`
  } catch {
    return null
  }
}
