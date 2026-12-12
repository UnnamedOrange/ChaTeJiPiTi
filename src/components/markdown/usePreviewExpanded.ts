import { useCallback, useEffect, useState } from 'react'

/** 页面内展开预览：只用组件状态切换布局，不进入浏览器全屏。 */
export const usePreviewExpanded = () => {
  const [expanded, setExpanded] = useState(false)
  const toggle = useCallback(() => setExpanded((value) => !value), [])
  const collapse = useCallback(() => setExpanded(false), [])

  useEffect(() => {
    if (!expanded) {
      return
    }
    // 焦点在预览所在的父页面时，Escape 收起；iframe 内的按键不会冒泡到父页面。
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExpanded(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [expanded])

  return { expanded, toggle, collapse }
}
