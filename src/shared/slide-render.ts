import { composes, expandTree, includeProblem, type IncludeLoader, type Node } from './include'
import { fileIdOf } from './file-ref'
import { parseMd, renderHtml, type RenderResolver } from './markdown'
import { isImageRef, isPageId, refUrl } from './model'
import type { PageProperties } from './page-properties'
import { isHidden, isPlainCss, schemeOf, slidesMarkdown, type Deck, type Slide } from './slides'

// Slides laid out and rendered (spec: 2026-12-28-slides), the same in the admin and on the server.

/** What a theme page's children give: layouts by title, and the style pages, all in effect. */
export interface SlideTheme {
  layouts: Map<string, { id: string, model: 'markdown' | 'tsx', body: string }>
  styles: Map<string, string>
}

export interface ComposedSlide {
  slide: Slide
  /** Its place in the source, hidden ones counted. */
  index: number
  /** The layout in use. */
  layout: string
  tree: Node
  /** The layout asked for, when there is none of that name. */
  missing?: string
}

/** Layouts that come with myo; slides.css says how they look. */
export const LAYOUTS = ['default', 'cover', 'intro', 'center', 'section', 'statement', 'fact', 'quote', 'two-cols', 'two-cols-header', 'image', 'image-left', 'image-right', 'full', 'end']

export const layoutOf = (s: Slide, index: number) => typeof s.data.layout === 'string' && s.data.layout.trim() || (index ? 'default' : 'cover')

const box = (className: string[], children: Node[]): Node => ({ type: 'blockquote', data: { hName: 'div', hProperties: { className } }, children })

/** Settings as `:param` takes them: text. */
const textProps = (data: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(data).flatMap(([k, v]) => ['string', 'number', 'boolean'].includes(typeof v) ? [[k, String(v)]] : []))

export interface ComposeSlides {
  /** The slides page. */
  root: string
  load: IncludeLoader
  theme: SlideTheme | null
  /** Filled with the style pages the slides include. */
  styles: Map<string, string>
  properties?: PageProperties
}

export async function composeSlides(deck: Deck, opts: ComposeSlides): Promise<ComposedSlide[]> {
  const { theme, load, styles, properties } = opts
  // All slots of all slides in one expansion: its limits are the page's.
  const written: Node = { type: 'root', children: deck.slides.flatMap(s => s.slots.map(x => parseMd(x.md))) }
  const used = deck.slides.some(s => s.slots.some(x => composes(x.md)))
  const bodies = (used ? await expandTree(written, { root: opts.root, load, styles, properties }) : written).children!
  let at = 0
  return Promise.all(deck.slides.map((slide, index) => {
    const slots = slide.slots.map(x => ({ name: x.name, children: bodies[at++].children ?? [] }))
    return lay(slide, index, slots)
  }))

  async function lay(slide: Slide, index: number, slots: { name: string, children: Node[] }[]): Promise<ComposedSlide> {
    const asked = layoutOf(slide, index)
    const themed = theme?.layouts.get(asked)
    const missing = !themed && !LAYOUTS.includes(asked)
    const layout = missing ? 'default' : asked
    const problem = slide.problem ? [includeProblem(`这一页的设置写错了：${slide.problem}`)] : []
    const done = (children: Node[]): ComposedSlide => ({ slide, index, layout, tree: { type: 'root', children: [...problem, ...children] }, ...(missing ? { missing: asked } : {}) })

    if (themed?.model === 'tsx') {
      const named = slots.slice(1).map((s): Node => ({ type: 'blockquote', data: { hName: 'div', hProperties: { dataMyoSlot: s.name } }, children: s.children }))
      return done([{ type: 'containerDirective', name: 'component', attributes: { id: themed.id, props: JSON.stringify(slide.data) }, children: [...slots[0].children, ...named] }])
    }
    if (themed) {
      const tree = await expandTree(parseMd(themed.body), { root: themed.id, load, styles, properties, props: textProps(slide.data), slot: slots[0].children, slots: Object.fromEntries(slots.map(s => [s.name, s.children])) })
      return done([box(['slide-layout'], tree.children ?? [])])
    }
    // Every slot is shown, also one the layout does not know: text must not go missing.
    return done(slots.filter((s, i) => !i || s.children.length).map(s => box(['slide-slot', `slide-slot-${s.name.replace(/[^\w-]/g, '-')}`], s.children)))
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const styleAttr = (vars: Record<string, string>) => esc(Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';'))
/** An address inside a CSS `url("…")`. */
const cssUrl = (url: string) => `url("${url.replace(/["\\\n\r\f]/g, c => encodeURIComponent(c))}")`

/** A slide's own look. `image` is a variable, for slides.css and for themes. */
function ownStyle(data: Record<string, unknown>, file: (id: string) => string) {
  const out: Record<string, string> = {}
  const url = (v: unknown) => typeof v === 'string' && isImageRef(v.trim()) ? cssUrl(refUrl(v.trim(), file)) : null
  const scheme = schemeOf(data)
  if (scheme) out['color-scheme'] = scheme
  const image = url(data.image)
  if (image) out['--slide-image'] = image
  const back = url(data.background)
  if (back) out['background'] = `${back} center / cover no-repeat`
  else if (typeof data.background === 'string' && isPlainCss(data.background)) out['background'] = data.background.trim()
  return out
}

export function slideHtml(s: ComposedSlide, resolver: RenderResolver): string {
  const own = typeof s.slide.data.class === 'string' ? s.slide.data.class.split(/\s+/).filter(Boolean) : []
  const style = styleAttr(ownStyle(s.slide.data, id => resolver.file(id)))
  return `<section class="${esc(['slide', `slide-${s.layout.replace(/[^\w-]/g, '-')}`, ...own].join(' '))}" data-slide="${s.index}"${style ? ` style="${style}"` : ''}>${renderHtml(s.tree, resolver)}</section>`
}

/** The attributes of the element around slides. `styles`: the style pages to apply, by id. */
export function deckAttributes(deck: Deck, styles: Iterable<string>) {
  const { ratio, width, scheme, vars } = deck.settings
  return {
    class: 'deck prose prose-myo',
    'data-myo-css': [...styles].join(' '),
    style: { '--slide-w': String(width), '--slide-h': String(Math.round(width / ratio * 100) / 100), ...(scheme === 'auto' ? {} : { 'color-scheme': scheme }), ...vars },
  }
}

export function deckHtml(deck: Deck, slides: ComposedSlide[], styles: Iterable<string>, resolver: RenderResolver): string {
  const a = deckAttributes(deck, styles)
  return `<div class="${a.class}" data-myo-css="${esc(a['data-myo-css'])}" style="${styleAttr(a.style)}">${slides.filter(s => !isHidden(s.slide)).map(s => slideHtml(s, resolver)).join('')}</div>`
}

/** One sheet of paper per slide. Page sizes take no variables, so each deck needs its own rule. */
export const printRule = (deck: Deck) => `@page{size:${deck.settings.width}px ${Math.ceil(deck.settings.width / deck.settings.ratio)}px;margin:0}`

/**
 * The slides' text as one tree, with the pictures their settings name: for search and the page's lead image, and with
 * `all` for links. Without it slides left out of the show are left out: visitors search the same index.
 */
export function slidesTree(deck: Deck, all = false): Node {
  const slides = all ? deck.slides : deck.slides.filter(s => !isHidden(s))
  const images = slides.flatMap(s => [s.data.image, s.data.background]).filter((v): v is string => typeof v === 'string' && fileIdOf(v.trim()) !== null)
  return { type: 'root', children: [...images.map((v): Node => ({ type: 'paragraph', children: [{ type: 'image', url: v.trim(), alt: '' }] })), ...parseMd(slidesMarkdown(slides)).children ?? []] }
}

export const themeOf = (deck: Deck) => deck.settings.theme && isPageId(deck.settings.theme) ? deck.settings.theme : null
