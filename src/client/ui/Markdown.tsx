import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import { mentionIconOf, parseMd, renderHtml, type Node } from '@/shared/markdown'
import { composes, expandTree } from '@/shared/include'
import { adminIncludeLoader } from '../compose'
import { loadRuntime, setComponentPage } from '../components'
import { fileUrl } from '@/shared/model'
import { api } from '../api'
import { nodeOf, useCurrentWorkspace, useNodes, useTreeVersion, wsApi } from '../store'
import { EmbeddedView } from './collection/EmbeddedView'
import { enhanceCodeBlocks, enhanceTabs } from './codeblocks'
import { Toc } from './doc/Toc'
import { IncludedStyles } from './UserStyles'

type Size = { width: number, height: number, mime: string }
// Stored image size and type, fetched once per file. Body images need them for their URLs and srcset (see RenderResolver.image).
const imageSizes = new Map<string, Size | null>()
const requested = new Set<string>()
const listeners = new Set<() => void>()

function useImageSizes(md: string) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion(v => v + 1)
    listeners.add(bump)
    const ids = [...new Set([...md.matchAll(/!\[[^\]]*\]\(file:([0-9A-Z]+)/g)].map(m => m[1]))].filter(id => !requested.has(id))
    if (ids.length) {
      ids.forEach(id => requested.add(id))
      void api<Record<string, { width: number | null, height: number | null, mime: string }>>(wsApi('/files/info'), { body: { ids } })
        .then(rows => {
          for (const id of ids) { const r = rows[id]; imageSizes.set(id, r ? { width: r.width ?? 0, height: r.height ?? 0, mime: r.mime } : null) }
          listeners.forEach(l => l())
        })
        .catch(() => ids.forEach(id => requested.delete(id)))
    }
    return () => { listeners.delete(bump) }
  }, [md])
  return version
}

/** Page ids a body mentions: `:page{#id}`, `:page[text]{#id}` and `[text](page:id)`. */
const MENTION_RE = /:page(?:\[[^\]\n]*\])?\{#([^}\s]+)\}|\]\(page:([^)\s]+)\)/g

const NO_STYLES = new Map<string, string>()

/**
 * The body with its includes expanded (shared/include.ts), for page `pageId`. Until the first expansion
 * arrives, and while a newer one is on its way, the last result stands in so the preview does not flicker.
 */
function useExpanded(md: string, pageId: string | undefined, pages: number): { source: string | Node, styles: Map<string, string> } {
  const [done, setDone] = useState<{ source: Node, styles: Map<string, string> } | null>(null)
  const active = !!pageId && composes(md)
  useEffect(() => {
    if (!active) return
    let live = true
    const timer = setTimeout(() => {
      const styles = new Map<string, string>()
      void expandTree(parseMd(md), { root: pageId!, placeholders: true, load: adminIncludeLoader, styles })
        .then(source => { if (live) setDone({ source, styles }) })
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [md, pageId, active, pages])
  return active && done ? done : { source: md, styles: NO_STYLES }
}

/** Rendered body. Mentions resolve against the page cache, so renames show up immediately. */
export function Markdown({ md, className, toc, pageId }: { md: string, className?: string, toc?: boolean, pageId?: string }) {
  const mentioned = useMemo(() => [...md.matchAll(MENTION_RE)].map(m => m[1] ?? m[2]), [md])
  useNodes(mentioned)
  const pages = useTreeVersion()
  const { source, styles } = useExpanded(md, pageId, pages)
  const navigate = useNavigate()
  const ref = useRef<HTMLDivElement>(null)
  const [mounts, setMounts] = useState<{ el: Element, viewId: string }[]>([])
  const [zoom, setZoom] = useState<{ thumb: string, full: string } | null>(null)
  const sizesVersion = useImageSizes(md)
  const mentionIcons = useCurrentWorkspace()?.mentionIcons ?? true

  const html = useMemo(() => {
    return renderHtml(source, {
      // Undefined while the title is on its way: a neutral link, not a broken one.
      page: id => {
        const n = nodeOf(id)
        if (n === undefined) return { title: '…', href: `/p/${id}` }
        return n ? { title: n.title || '未命名', href: `/p/${id}`, icon: mentionIcons ? mentionIconOf(n, id => fileUrl(id, 320)) : undefined } : null
      },
      file: (id, w) => fileUrl(id, w),
      image: id => imageSizes.get(id) ?? null,
    })
  }, [source, pages, sizesVersion, mentionIcons])

  useEffect(() => {
    const root = ref.current
    if (!root) return
    setMounts([...root.querySelectorAll('.view-embed')].map(el => ({ el, viewId: el.getAttribute('data-view-id') ?? '' })))
    enhanceCodeBlocks(root)
    enhanceTabs(root)
    // Embedded TSX pages mount in place (src/components/runtime.tsx).
    if (!root.querySelector('[data-myo-component]')) return
    let live = true
    setComponentPage(pageId ?? '')
    void loadRuntime().then(r => { if (live) r.mountAll(root) })
    return () => { live = false; void loadRuntime().then(r => r.unmountAll(root)) }
  }, [html, pageId])

  const onClick = (e: React.MouseEvent) => {
    const img = (e.target as HTMLElement).closest<HTMLImageElement>('img[data-full]')
    if (img && !img.closest('a')) { setZoom({ thumb: img.currentSrc || img.src, full: img.dataset.full! }); return }
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('/p/')) { e.preventDefault(); navigate(href) }
    else if (href === '#') e.preventDefault()
    else if (/^https?:/.test(href)) { e.preventDefault(); window.open(href, '_blank', 'noopener') }
  }

  return (
    <>
      {styles.size > 0 && <IncludedStyles styles={styles} />}
      <div ref={ref} data-myo-css={styles.size ? [...styles.keys()].join(' ') : undefined} onClick={onClick} className={`prose prose-myo admin-prose ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />
      {mounts.map((m, i) => createPortal(<EmbeddedView viewId={m.viewId} />, m.el, `${m.viewId}-${i}`))}
      {toc && <Toc root={ref} html={html} />}
      {zoom && <Lightbox {...zoom} onClose={() => setZoom(null)} />}
    </>
  )
}

/** A body image's original, full screen. Shows the thumbnail already on screen until the original loads. */
function Lightbox({ thumb, full, onClose }: { thumb: string, full: string, onClose: () => void }) {
  const [src, setSrc] = useState(thumb)
  useEffect(() => {
    const img = new Image()
    img.onload = () => setSrc(full)
    img.src = full
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', key)
    return () => { img.onload = null; document.removeEventListener('keydown', key) }
  }, [full, onClose])
  return createPortal(
    <div onClick={onClose} className="fixed inset-0 z-[70] bg-black/85 flex items-center justify-center cursor-zoom-out motion-safe:animate-fade-in">
      <img src={src} alt="" className="max-w-[96vw] max-h-[96dvh] object-contain" />
    </div>,
    document.body,
  )
}
