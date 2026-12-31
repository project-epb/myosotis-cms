import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import type { EmojiStyle } from '@/shared/emoji-style'
import { mentionIconOf, parseMd, renderHtml, type Node, type RenderResolver } from '@/shared/markdown'
import { composes, expandTree } from '@/shared/include'
import { propertyPageIds, type PageProperties } from '@/shared/page-properties'
import { adminIncludeLoader } from '../compose'
import { loadRuntime, setComponentPage } from '../components'
import { fileUrl, posterUrl } from '@/shared/model'
import { mentionedIds, sizedIds } from '@/shared/refs'
import { enhanceGalleries, enhanceTabs } from '@/shared/widgets'
import { imageSize, onImageSizes, requestImageSizes } from '../imageSizes'
import { nodeOf, useCurrentWorkspace, useEmojiStyle, useNodes, useTreeVersion } from '../store'
import { EmbeddedView } from './collection/EmbeddedView'
import { enhanceCodeBlocks, redrawCodeBlock } from './codeblocks'
import { patchBody } from './patch'
import { Toc } from './doc/Toc'
import { usePageLink } from './peek'
import { DiagramViewer, bodyDiagrams, diagramAt, type DiagramView } from './DiagramViewer'
import { ImageViewer, bodyImages, viewerImage, type ImageView } from './ImageViewer'
import { ChangeMarks, type LiveBody } from './ChangeMarks'
import { IncludedStyles } from './UserStyles'

export function useImageSizes(ids: string[]) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const off = onImageSizes(() => setVersion(v => v + 1))
    requestImageSizes(ids)
    return off
  }, [ids])
  return version
}

/** Names the pages and files a body refers to, from the page cache. */
export const bodyResolver = (mentionIcons: boolean, emojiStyle: EmojiStyle, track?: boolean): RenderResolver => ({
  // Undefined while the title is on its way: a neutral link, not a broken one.
  page: id => {
    const n = nodeOf(id)
    if (n === undefined) return { title: '…', href: `/p/${id}` }
    return n ? { title: n.title || '未命名', href: `/p/${id}`, icon: mentionIcons ? mentionIconOf(n, fileUrl, emojiStyle) : undefined } : null
  },
  file: (id, w) => fileUrl(id, w),
  image: id => imageSize(id),
  poster: id => imageSize(id)?.poster ? posterUrl(id) : null,
  track,
})

// A mention whose icon cannot be shown gets the glyph of a page without one. Bodies are plain HTML, with nothing on the
// pictures to tell; listening from the start misses none.
document.addEventListener('error', e => {
  const icon = (e.target as Element).closest?.('.mention-icon'), id = icon?.closest<HTMLElement>('[data-page-id]')?.dataset.pageId
  const page = id && nodeOf(id), look = page && mentionIconOf({ ...page, icon: null }, fileUrl)
  if (!look || !('glyph' in look)) return
  const glyph = document.createElement('span')
  glyph.className = `mention-icon mention-glyph-${look.glyph}`
  icon!.replaceWith(glyph)
}, true)

/** Follows a link clicked in a rendered body. */
export function useLinkClick() {
  const navigate = useNavigate()
  const pageLink = usePageLink()
  return (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    const page = /^\/p\/([^/?#]+)$/.exec(href)
    if (page) pageLink(page[1]).onClick(e)
    else if (href.startsWith('/p/')) { e.preventDefault(); navigate(href) }
    else if (href === '#') e.preventDefault()
    else if (/^https?:/.test(href)) { e.preventDefault(); window.open(href, '_blank', 'noopener') }
  }
}

const NO_STYLES = new Map<string, string>()

/** `md` is what it was made from, which may be behind what is written by now. */
interface Expanded { md: string, source: string | Node, styles: Map<string, string> }

/**
 * The body with its includes expanded (shared/include.ts), for page `pageId`. Until the first expansion
 * arrives, and while a newer one is on its way, the last result stands in so the preview does not flicker.
 */
function useExpanded(md: string, pageId: string | undefined, pages: number, properties: PageProperties | undefined): Expanded {
  const [done, setDone] = useState<Expanded | null>(null)
  const active = !!pageId && composes(md)
  useEffect(() => {
    if (!active) return
    let live = true
    const timer = setTimeout(() => {
      const styles = new Map<string, string>()
      void expandTree(parseMd(md), { root: pageId!, placeholders: true, load: adminIncludeLoader, styles, track: true, properties })
        .then(source => { if (live) setDone({ md, source, styles }) })
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [md, pageId, active, pages, properties])
  return active && done ? done : { md, source: md, styles: NO_STYLES }
}

/** Rendered body. Mentions resolve against the page cache, so renames show up immediately. */
export function Markdown({ md, className, toc, pageId, properties, live, onShown, onJump }: { /** The body is drawn, from this source; keep it the same function. */ onShown?: (md: string) => void, /** Goes to a heading picked in the contents, where the body scrolls in a box of its own. */ onJump?: (el: HTMLElement) => void, md: string, className?: string, toc?: boolean, pageId?: string, /** The page's own, for `:prop`; the same object until they change. */ properties?: PageProperties, /** The room `md` comes from, to show what agents change in it. */ live?: LiveBody }) {
  const mentioned = useMemo(() => [...mentionedIds(md), ...(properties && composes(md) ? propertyPageIds(properties) : [])], [md, properties])
  useNodes(mentioned)
  const pages = useTreeVersion()
  const { md: from, source, styles } = useExpanded(md, pageId, pages, properties)
  const followLink = useLinkClick()
  const ref = useRef<HTMLDivElement>(null)
  /** Components have been mounted in it. */
  const mounted = useRef(false)
  const [mounts, setMounts] = useState<{ el: Element, viewId: string, key: number }[]>([]), embedded = useRef(0)
  const [view, setView] = useState<ImageView | null>(null)
  const [diagram, setDiagram] = useState<DiagramView | null>(null)
  const sizesVersion = useImageSizes(useMemo(() => sizedIds(md), [md]))
  const mentionIcons = useCurrentWorkspace()?.mentionIcons ?? true, emojiStyle = useEmojiStyle()

  const html = useMemo(() => {
    return renderHtml(source, bodyResolver(mentionIcons, emojiStyle, !!pageId))
  }, [source, pages, sizesVersion, mentionIcons, emojiStyle, pageId])

  // Before it is painted, and before what goes by its heights (SplitView) measures it.
  useLayoutEffect(() => {
    const root = ref.current
    if (!root) return
    const { stay, rows } = patchBody(root, html, (was, pre) => redrawCodeBlock(was, pre, !!pageId))
    const embeds = [...root.querySelectorAll('.view-embed')]
    setMounts(old => old.length === embeds.length && old.every((m, i) => m.el === embeds[i]) ? old : embeds.map(el => ({ el, viewId: el.getAttribute('data-view-id') ?? '', key: old.find(m => m.el === el)?.key ?? ++embedded.current })))
    enhanceCodeBlocks(root, !!pageId)
    enhanceTabs(root)
    enhanceGalleries(root)
    for (const { el, left } of rows) el.scrollLeft = left
    // Not in canvas notes (no pageId): pictures do not open there (canvas.css).
    if (pageId) for (const img of bodyImages(root)) {
      if (img.closest('[data-myo-component]')) continue
      img.tabIndex = 0
      img.setAttribute('role', 'button')
      img.setAttribute('aria-label', img.alt ? `查看图片：${img.alt}` : '查看图片')
    }
    // Embedded TSX pages mount in place (src/components/runtime.tsx).
    // Also when the last one was just removed; those that stay keep their state.
    if (!root.querySelector('[data-myo-component]') && !mounted.current) return
    mounted.current = true
    let live = true
    void loadRuntime().then(r => {
      for (const { el, content } of stay) r.stay(el, content)
      if (!live) return
      setComponentPage(pageId ?? '')
      r.mountAll(root)
    })
    return () => { live = false }
  }, [html, pageId])
  useLayoutEffect(() => { onShown?.(from) }, [from, html, onShown])
  useEffect(() => {
    const root = ref.current
    return () => { if (root && mounted.current) void loadRuntime().then(r => r.unmountAll(root)) }
  }, [])

  const enlarge = (target: EventTarget) => openImage(target) || openDiagram(target as Element)
  const openDiagram = (target: Element) => {
    const found = pageId ? diagramAt(ref.current!, target) : null
    if (found) setDiagram(found)
    return !!found
  }
  const openImage = (target: EventTarget) => {
    const images = bodyImages(ref.current!), index = images.indexOf(target as HTMLImageElement)
    if (index < 0) return false
    setView({ images: images.map(viewerImage), index })
    return true
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key === 'Enter' || e.key === ' ') && enlarge(e.target)) e.preventDefault()
  }
  const onClick = (e: React.MouseEvent) => {
    if (enlarge(e.target)) e.preventDefault()
    else followLink(e)
  }

  return (
    <>
      {styles.size > 0 && <IncludedStyles styles={styles} />}
      <div ref={ref} data-myo-css={styles.size ? [...styles.keys()].join(' ') : undefined} onClick={onClick} onKeyDown={onKeyDown} className={`prose prose-myo admin-prose ${className ?? ''}`} />
      {mounts.map(m => createPortal(<EmbeddedView viewId={m.viewId} />, m.el, m.key))}
      {pageId && <ChangeMarks root={ref} html={html} live={live} />}
      {toc && <Toc root={ref} html={html} onJump={onJump} />}
      <DiagramViewer view={diagram} onClose={() => setDiagram(null)} returnTo={index => ref.current ? bodyDiagrams(ref.current)[index] : undefined}
        onLink={e => { followLink(e); if (!/^(https?:|#)/.test((e.target as Element).closest('a')?.getAttribute('href') ?? '')) setDiagram(null) }} />
      <ImageViewer view={view} pageId={pageId} onClose={() => setView(null)} onMove={index => setView(v => v && { ...v, index })}
        returnTo={full => ref.current && bodyImages(ref.current).find(img => viewerImage(img).full === full)} />
    </>
  )
}
