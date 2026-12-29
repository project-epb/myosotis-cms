import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { propertyPageIds, type PageProperties } from '@/shared/page-properties'
import { mentionedIds, sizedIds } from '@/shared/refs'
import { composeSlides, deckAttributes, layoutOf, slideHtml, themeOf, type ComposedSlide, type SlideTheme } from '@/shared/slide-render'
import { isHidden, parseDeck, type Deck } from '@/shared/slides'
import { enhanceGalleries, enhanceTabs } from '@/shared/widgets'
import { adminIncludeLoader } from '../../compose'
import { loadRuntime, setComponentPage } from '../../components'
import { nodeOf, useChildren, useCurrentWorkspace, useEmojiStyle, useNodes, useTreeVersion } from '../../store'
import { enhanceCodeBlocks } from '../codeblocks'
import { EmbeddedView } from '../collection/EmbeddedView'
import { bodyResolver, useImageSizes, useLinkClick } from '../Markdown'
import { IncludedStyles } from '../UserStyles'
import '@/shared/slides.css'

// Slides in the admin, from their source as it is typed.

export interface DeckView {
  deck: Deck
  slides: ComposedSlide[]
  /** Those the show has, in order. */
  shown: ComposedSlide[]
  styles: Map<string, string>
  html: (s: ComposedSlide) => string
  pageId: string
  /** What the author should know of the theme. */
  themeProblem: string | null
}

/** The slides of page `pageId`; null until they are first laid out. */
export function useDeck(md: string, pageId: string, properties: PageProperties | undefined): DeckView | null {
  const deck = useMemo(() => parseDeck(md), [md])
  const themeId = themeOf(deck)
  useNodes(useMemo(() => [...mentionedIds(md), ...(properties ? propertyPageIds(properties) : []), ...(themeId ? [themeId] : []), pageId], [md, properties, themeId, pageId]))
  const kids = useChildren(themeId, { enabled: !!themeId, limit: 200 })
  const pages = useTreeVersion(), sizes = useImageSizes(useMemo(() => sizedIds(md), [md]))
  const mentionIcons = useCurrentWorkspace()?.mentionIcons ?? true, emojiStyle = useEmojiStyle()
  const names = new Set(deck.slides.map(layoutOf))
  const parts = !themeId ? [] : (kids?.nodes ?? []).filter(k => k.kind === 'page' && (k.contentModel === 'css' || ((k.contentModel === 'markdown' || k.contentModel === 'tsx') && names.has(k.title.trim()))))
  const partsKey = parts.map(p => `${p.id}:${p.updatedAt}:${p.title}`).join()

  const [done, setDone] = useState<{ deck: Deck, slides: ComposedSlide[], styles: Map<string, string> } | null>(null)
  const first = useRef(true)
  useEffect(() => {
    let live = true
    const run = async () => {
      const theme: SlideTheme = { layouts: new Map(), styles: new Map() }
      const targets = await Promise.all(parts.map(p => adminIncludeLoader(p.id).catch(() => null)))
      targets.forEach((x, i) => {
        if (!x || 'error' in x) return
        const { id, title } = parts[i]
        if (x.model === 'css') theme.styles.set(id, x.body)
        else if ((x.model === 'markdown' || x.model === 'tsx') && !theme.layouts.has(title.trim())) theme.layouts.set(title.trim(), { id, model: x.model, body: x.body })
      })
      const styles = new Map(theme.styles)
      const slides = await composeSlides(deck, { root: pageId, load: adminIncludeLoader, theme, styles, properties })
      if (live) { first.current = false; setDone({ deck, slides, styles }) }
    }
    const timer = setTimeout(() => void run(), first.current ? 0 : 120)
    return () => { live = false; clearTimeout(timer) }
  }, [deck, pageId, properties, partsKey, pages])

  const theme = themeId ? nodeOf(themeId) : null
  const themeProblem = deck.settings.theme && !themeId ? '主题要填写页面 ID' : !themeId || theme === undefined ? null
    : !theme ? '找不到主题页，或者你无权查看，现在用的是内置布局'
    : nodeOf(pageId)?.isPublic && (!theme.isPublic || parts.some(p => !p.isPublic)) ? '这份幻灯片是公开的，但主题没有全部公开，访客看到的会是内置布局' : null

  return useMemo(() => {
    if (!done) return null
    const resolver = bodyResolver(mentionIcons, emojiStyle), cache = new Map<ComposedSlide, string>()
    return {
      ...done, pageId, themeProblem, shown: done.slides.filter(s => !isHidden(s.slide)),
      html: s => { if (!cache.has(s)) cache.set(s, slideHtml(s, resolver)); return cache.get(s)! },
    }
  }, [done, pages, sizes, mentionIcons, emojiStyle, pageId, themeProblem])
}

export function DeckStyles({ view }: { view: DeckView }) {
  return view.styles.size > 0 ? <IncludedStyles styles={view.styles} /> : null
}

/** Slides as elements, with everything in them alive. `onRender` hears of each new set. */
export function DeckBody({ view, slides, style, onRender }: { view: DeckView, slides: ComposedSlide[], style?: CSSProperties, onRender?: (el: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const mounted = useRef(false)
  const [embeds, setEmbeds] = useState<{ el: Element, id: string }[]>([])
  const onLink = useLinkClick()
  const html = slides.map(view.html).join('')
  useEffect(() => {
    const root = ref.current!
    setEmbeds([...root.querySelectorAll('.view-embed')].map(el => ({ el, id: el.getAttribute('data-view-id') ?? '' })))
    enhanceCodeBlocks(root)
    enhanceTabs(root)
    enhanceGalleries(root)
    onRender?.(root)
    if (!root.querySelector('[data-myo-component]') && !mounted.current) return
    mounted.current = true
    let live = true
    void loadRuntime().then(r => {
      if (!live) return
      setComponentPage(view.pageId)
      r.mountAll(root)
    })
    return () => { live = false }
  }, [html, view.pageId])
  useEffect(() => {
    const root = ref.current
    return () => { if (root && mounted.current) void loadRuntime().then(r => r.unmountAll(root)) }
  }, [])
  const { style: { 'color-scheme': colorScheme, ...vars }, ...attrs } = deckAttributes(view.deck, view.styles.keys()) as { class: string, 'data-myo-css': string, style: Record<string, string> }
  return (
    <>
      <div ref={ref} className={attrs.class} data-myo-css={attrs['data-myo-css']} style={{ ...vars, colorScheme, ...style } as CSSProperties} onClick={onLink} dangerouslySetInnerHTML={{ __html: html }} />
      {embeds.map((m, i) => createPortal(<EmbeddedView viewId={m.id} />, m.el, `${m.id}-${i}`))}
    </>
  )
}

/** One slide as wide as the space it gets. */
export function SlideFrame({ view, slide, className, onRender }: { view: DeckView, slide: ComposedSlide, className?: string, onRender?: (el: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  const { width, ratio } = view.deck.settings
  useEffect(() => {
    const size = new ResizeObserver(([e]) => setScale(e.contentRect.width / width))
    size.observe(ref.current!)
    return () => size.disconnect()
  }, [width])
  return (
    <div ref={ref} className={`slide-frame ${className ?? ''}`} style={{ aspectRatio: String(ratio) }}>
      <DeckBody view={view} slides={[slide]} style={{ transform: `scale(${scale})`, visibility: scale ? undefined : 'hidden' }} onRender={onRender} />
    </div>
  )
}
