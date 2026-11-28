import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import { renderHtml } from '@/shared/markdown'
import { useTree } from '../store'
import { EmbeddedView } from './collection/EmbeddedView'
import { enhanceCodeBlocks, enhanceTabs } from './codeblocks'

/** Rendered body. Mentions resolve against the live tree, so renames show up immediately. */
export function Markdown({ md, className }: { md: string, className?: string }) {
  const tree = useTree()
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)
  const [mounts, setMounts] = useState<{ el: Element, viewId: string }[]>([])

  const html = useMemo(() => {
    const byId = new Map(tree.map(n => [n.id, n]))
    return renderHtml(md, {
      page: id => { const n = byId.get(id); return n ? { title: n.title || '未命名', href: `/p/${id}` } : null },
      file: id => `/files/${id}`,
    })
  }, [md, tree])

  useEffect(() => {
    const root = ref.current
    if (!root) return
    setMounts([...root.querySelectorAll('.view-embed')].map(el => ({ el, viewId: el.getAttribute('data-view-id') ?? '' })))
    enhanceCodeBlocks(root)
    enhanceTabs(root)
  }, [html])

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('/p/')) { e.preventDefault(); navigate(href) }
    else if (href === '#') e.preventDefault()
    else if (/^https?:/.test(href)) { e.preventDefault(); window.open(href, '_blank', 'noopener') }
  }

  return (
    <>
      <div ref={ref} onClick={onClick} className={`prose prose-sili ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />
      {mounts.map((m, i) => createPortal(<EmbeddedView viewId={m.viewId} />, m.el, `${m.viewId}-${i}`))}
    </>
  )
}
