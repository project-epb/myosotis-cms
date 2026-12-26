import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import { mentionIconOf, parseMd, renderHtml, type Node } from '@/shared/markdown'
import { composes, expandTree } from '@/shared/include'
import { propertyPageIds, type PageProperties } from '@/shared/page-properties'
import { adminIncludeLoader } from '../compose'
import { loadRuntime, setComponentPage } from '../components'
import { fileUrl } from '@/shared/model'
import { imageIds, mentionedIds } from '@/shared/refs'
import { imageSize, onImageSizes, requestImageSizes } from '../imageSizes'
import { nodeOf, useCurrentWorkspace, useNodes, useTreeVersion } from '../store'
import { EmbeddedView } from './collection/EmbeddedView'
import { enhanceCodeBlocks, enhanceSlideshows, enhanceTabs } from './codeblocks'
import { Toc } from './doc/Toc'
import { usePageLink } from './peek'
import { ChangeMarks, type LiveBody } from './ChangeMarks'
import { IncludedStyles } from './UserStyles'

function useImageSizes(md: string) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const off = onImageSizes(() => setVersion(v => v + 1))
    requestImageSizes(imageIds(md))
    return off
  }, [md])
  return version
}

const NO_STYLES = new Map<string, string>()

/**
 * The body with its includes expanded (shared/include.ts), for page `pageId`. Until the first expansion
 * arrives, and while a newer one is on its way, the last result stands in so the preview does not flicker.
 */
function useExpanded(md: string, pageId: string | undefined, pages: number, properties: PageProperties | undefined): { source: string | Node, styles: Map<string, string> } {
  const [done, setDone] = useState<{ source: Node, styles: Map<string, string> } | null>(null)
  const active = !!pageId && composes(md)
  useEffect(() => {
    if (!active) return
    let live = true
    const timer = setTimeout(() => {
      const styles = new Map<string, string>()
      void expandTree(parseMd(md), { root: pageId!, placeholders: true, load: adminIncludeLoader, styles, track: true, properties })
        .then(source => { if (live) setDone({ source, styles }) })
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [md, pageId, active, pages, properties])
  return active && done ? done : { source: md, styles: NO_STYLES }
}

/** Rendered body. Mentions resolve against the page cache, so renames show up immediately. */
export function Markdown({ md, className, toc, pageId, properties, live }: { md: string, className?: string, toc?: boolean, pageId?: string, /** The page's own, for `:prop`; the same object until they change. */ properties?: PageProperties, /** The room `md` comes from, to show what agents change in it. */ live?: LiveBody }) {
  const mentioned = useMemo(() => [...mentionedIds(md), ...(properties && composes(md) ? propertyPageIds(properties) : [])], [md, properties])
  useNodes(mentioned)
  const pages = useTreeVersion()
  const { source, styles } = useExpanded(md, pageId, pages, properties)
  const navigate = useNavigate()
  const pageLink = usePageLink()
  const ref = useRef<HTMLDivElement>(null)
  /** Components have been mounted in it. */
  const mounted = useRef(false)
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
      image: id => imageSize(id),
      track: !!pageId,
    })
  }, [source, pages, sizesVersion, mentionIcons, pageId])

  useEffect(() => {
    const root = ref.current
    if (!root) return
    setMounts([...root.querySelectorAll('.view-embed')].map(el => ({ el, viewId: el.getAttribute('data-view-id') ?? '' })))
    enhanceCodeBlocks(root)
    enhanceTabs(root)
    enhanceSlideshows(root)
    // Embedded TSX pages mount in place (src/components/runtime.tsx).
    // Also when the last one was just removed; those that stay keep their state.
    if (!root.querySelector('[data-myo-component]') && !mounted.current) return
    mounted.current = true
    let live = true
    void loadRuntime().then(r => {
      if (!live) return
      setComponentPage(pageId ?? '')
      r.mountAll(root)
    })
    return () => { live = false }
  }, [html, pageId])
  useEffect(() => {
    const root = ref.current
    return () => { if (root && mounted.current) void loadRuntime().then(r => r.unmountAll(root)) }
  }, [])

  const onClick = (e: React.MouseEvent) => {
    const img = (e.target as HTMLElement).closest<HTMLImageElement>('img[data-full]')
    if (img && !img.closest('a')) { setZoom({ thumb: img.currentSrc || img.src, full: img.dataset.full! }); return }
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    const page = /^\/p\/([^/?#]+)$/.exec(href)
    if (page) pageLink(page[1]).onClick(e)
    else if (href.startsWith('/p/')) { e.preventDefault(); navigate(href) }
    else if (href === '#') e.preventDefault()
    else if (/^https?:/.test(href)) { e.preventDefault(); window.open(href, '_blank', 'noopener') }
  }

  return (
    <>
      {styles.size > 0 && <IncludedStyles styles={styles} />}
      <div ref={ref} data-myo-css={styles.size ? [...styles.keys()].join(' ') : undefined} onClick={onClick} className={`prose prose-myo admin-prose ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />
      {mounts.map((m, i) => createPortal(<EmbeddedView viewId={m.viewId} />, m.el, `${m.viewId}-${i}`))}
      {pageId && <ChangeMarks root={ref} html={html} live={live} />}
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
