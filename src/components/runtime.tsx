// The component runtime (spec: 2026-12-21-page-components). It mounts TSX pages straight into the page that
// embeds them: no iframe. Shared by the admin, the public site and share pages; built into
// public/myo-components/ with React and the myo:* modules as sibling ES modules, so every component, and
// every esm.sh package mapped through the page's import map, uses this one React.
import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { init as lexerReady, parse as parseImports } from 'es-module-lexer'
import { api, context, credential, safeMode, type MyoContext } from './context'
import { ViewingPage, refreshPages, useViewingPage } from './pages'
import { applySafeModeParam } from '../shared/safe-mode'

// A page may mount before its other scripts read ?safemode=1: honour it here first.
applySafeModeParam(location.search)

const BASE = new URL('./', import.meta.url).href
const BUILTIN: Record<string, string> = {
  'react': 'react.js',
  'react/jsx-runtime': 'jsx-runtime.js',
  'react/jsx-dev-runtime': 'jsx-runtime.js',
  'react-dom': 'react-dom.js',
  'react-dom/client': 'react-dom-client.js',
  'myo:context': 'context.js',
  'myo:query': 'query.js',
}

/** The import map a host page puts in its <head>, so packages importing bare `react` share this React. */
export const IMPORT_MAP = { imports: Object.fromEntries(Object.entries(BUILTIN).filter(([k]) => !k.startsWith('myo:')).map(([k, v]) => [k, BASE + v])) }

type Loaded = { id: string, title: string } & ({ model: 'tsx', source: string } | { model: 'markdown', html: string, css?: string, cssPages?: string })

async function fetchPage(id: string): Promise<Loaded> {
  const res = await fetch(api(`/api/code/${encodeURIComponent(id)}?${credential()}`), { credentials: 'same-origin' })
  // Workers types are in scope here too; their Response#json() returns unknown.
  const data = await res.json().catch(() => null) as (Loaded & { error?: string }) | null
  if (!res.ok || !data) throw new Error(data?.error ?? `组件加载失败（${res.status}）`)
  return data
}

// ---- compiling ----

const compiled = new Map<string, Promise<string>>()
/** TSX to an ES module, imports untouched. Sucrase only loads once a component needs it. */
function compile(source: string): Promise<string> {
  if (!compiled.has(source)) {
    compiled.set(source, import('sucrase').then(({ transform }) =>
      transform(source, { transforms: ['typescript', 'jsx'], jsxRuntime: 'automatic', production: true, filePath: 'page.tsx' }).code))
    compiled.get(source)!.catch(() => compiled.delete(source))
  }
  return compiled.get(source)!
}


/**
 * Loads pages as modules for one mount. Each mount gets its own loader, so a page edited since the last mount is
 * read again; within a mount a page imported twice is one module.
 */
class Loader {
  private modules = new Map<string, Promise<string>>()
  /** Every page asked for, with what it is made from; for one that could not be read, why. */
  readonly sources = new Map<string, string>()

  same(other: Loader) {
    return this.sources.size === other.sources.size && [...this.sources].every(([id, s]) => other.sources.get(id) === s)
  }

  private async read(id: string): Promise<Loaded> {
    this.sources.set(id, '')
    try {
      const page = await fetchPage(id)
      // Not the title: renaming a component leaves it as it is.
      this.sources.set(id, page.model === 'tsx' ? page.source : JSON.stringify([page.html, page.css, page.cssPages]))
      return page
    } catch (e) {
      this.sources.set(id, `error: ${(e as Error).message}`)
      throw e
    }
  }

  /** A blob URL for page `id` as an ES module. `stack` is the import chain, to report cycles. */
  page(id: string, stack: string[] = []): Promise<string> {
    if (stack.includes(id)) return Promise.reject(new Error('组件循环导入了自己'))
    if (!this.modules.has(id)) this.modules.set(id, this.read(id).then(p => p.model === 'tsx'
      ? this.module(p.source, [...stack, id])
      : blob(`import { markdownPage } from ${JSON.stringify(BASE + 'runtime.js')}\nexport default markdownPage(${JSON.stringify(p.html)}, ${JSON.stringify(p.css ?? '')}, ${JSON.stringify(p.cssPages ?? '')})`)))
    return this.modules.get(id)!
  }

  /** A blob URL for TSX source, its imports resolved: React, myo:* modules, other pages and https:// URLs. */
  async module(source: string, stack: string[]): Promise<string> {
    const code = await compile(source)
    await lexerReady
    // A real module lexer, not a regex: `from "x"` inside a string or a comment is not an import.
    const [imports] = parseImports(code)
    let out = '', at = 0
    for (const i of imports) {
      if (i.n === undefined || i.d === -2) continue // import.meta, or a computed dynamic import: left as written
      const url = await this.resolve(i.n, stack)
      // A static import's range is the bare specifier; a dynamic import's includes its quotes.
      out += code.slice(at, i.s) + (i.d > -1 ? JSON.stringify(url) : url)
      at = i.e
    }
    // Names the source in stack traces, which otherwise show a blob URL.
    return blob(`${out}${code.slice(at)}\n//# sourceURL=myo-page/${stack.at(-1)}.tsx`)
  }

  private resolve(spec: string, stack: string[]): Promise<string> | string {
    if (BUILTIN[spec]) return BASE + BUILTIN[spec]
    const page = /^myo:page\/([0-9A-HJKMNP-TV-Z]{26})$/.exec(spec)
    if (page) return this.page(page[1], stack)
    if (/^https?:\/\//.test(spec)) return spec
    if (spec.startsWith('myo:')) throw new Error(`没有这个模块：${spec}`)
    throw new Error(`不能导入「${spec}」：只支持 react、react-dom、myo:* 和 https:// 地址`)
  }
}

function blob(code: string) {
  return URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
}

// ---- Markdown pages as components ----

function pageHref(href: string) {
  return href.replace(/^myo:page\//, context().pageHref)
}

/**
 * A Markdown page imported into TSX. What it takes arrives as markers (shared/include.ts): React props fill the
 * `data-myo-param` spans, the properties of the page being read the `data-myo-prop` ones, children replace the default content of the `data-myo-slot`. `css` holds the style pages it includes, `cssPages` their ids.
 */
export function markdownPage(html: string, css = '', cssPages = '') {
  const useOwn = html.includes('data-myo-prop=') ? () => useViewingPage().properties : () => null
  return function MarkdownPage({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) {
    const own = JSON.stringify(useOwn())
    const ref = useRef<HTMLDivElement>(null)
    const [slot, setSlot] = useState<Element | null>(null)
    const values = JSON.stringify(props)
    const filled = children !== undefined && children !== null && children !== false
    useLayoutEffect(() => {
      const el = ref.current!
      el.innerHTML = html
      for (const a of el.querySelectorAll('a[href^="myo:page/"]')) a.setAttribute('href', pageHref(a.getAttribute('href')!))
      const params = JSON.parse(values) as Record<string, unknown>, properties = JSON.parse(own) as Record<string, unknown> | null
      for (const span of el.querySelectorAll<HTMLElement>('[data-myo-param],[data-myo-prop]')) {
        const { myoParam, myoProp } = span.dataset
        const v = myoParam !== undefined ? params[myoParam] : properties?.[myoProp!]
        span.style.whiteSpace = 'pre-line' // A value's line breaks show.
        span.textContent = v === undefined || v === null ? span.dataset.default ?? '' : myoParam !== undefined ? String(v) : propertyText(v)
      }
      const target = el.querySelector('[data-myo-slot]')
      // Before mounting, so components in the unused default never run.
      if (filled) target?.replaceChildren()
      setSlot(target)
      mountAll(el)
      return () => unmountAll(el)
    }, [values, own, filled])
    return <>{css && <style>{css}</style>}<div ref={ref} data-myo-css={cssPages || undefined} className="prose prose-myo max-w-none" />{slot && filled ? createPortal(children, slot) : null}</>
  }
}

/** A property's value as one line of text; the pages it links to by title. */
function propertyText(v: unknown): string {
  if (Array.isArray(v)) return v.map(propertyText).filter(Boolean).join('、')
  if (typeof v === 'boolean') return v ? '✓' : ''
  if (v && typeof v === 'object') {
    const o = v as { title?: string, name?: string, start?: string, end?: string }
    return o.title ?? o.name ?? (o.end ? `${o.start} → ${o.end}` : o.start) ?? ''
  }
  return String(v ?? '')
}

/** Content passed to a component from Markdown (`:::include`), already rendered; may hold more components. */
function Slot({ html, inline }: { html: string, inline: boolean }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current!
    mountAll(el)
    return () => unmountAll(el)
  }, [html])
  const Tag = inline ? 'span' : 'div'
  return <Tag ref={ref as never} style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />
}

class Boundary extends Component<{ children: ReactNode, inline: boolean }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError(error: unknown) { return { error } }
  render() {
    if (this.state.error) return <Problem inline={this.props.inline} message={String((this.state.error as Error)?.message ?? this.state.error)} />
    return this.props.children
  }
}

function Problem({ message, inline }: { message: string, inline: boolean }) {
  const Tag = inline ? 'span' : 'div'
  return <Tag className="myo-component-error" style={{ font: '13px/1.5 system-ui, sans-serif', color: '#b4442c', border: '1px dashed #d9a08f', borderRadius: 6, padding: inline ? '0 4px' : '6px 10px', whiteSpace: 'pre-wrap' }}>组件出错：{message}</Tag>
}

/** Holds a component's place while it waits for data (usePage, or a promise of its own). */
function Waiting({ inline }: { inline: boolean }) {
  const Tag = inline ? 'span' : 'div'
  return <Tag aria-busy="true" style={{ display: inline ? 'inline-block' : 'block', width: inline ? '3em' : undefined, height: inline ? '1em' : 64, borderRadius: 8, background: 'var(--myo-sunken, #8881)' }} />
}

// ---- mounting ----

/** The page each mounted component is on. */
const pages = new WeakMap<Element, MyoContext['page']>()
/** Taken from the component around it, if any: by the time that one mounts more, the global context may name another page. */
function pageAround(el: Element) {
  const outer = el.parentElement?.closest('[data-myo-component],[data-myo-preview]')
  return (outer && pages.get(outer)) ?? context().page
}
/** The container each was mounted for (mountAll). */
const owners = new WeakMap<Element, Element>()

/** Mounted components by element; null while one is still loading. */
const roots = new Map<Element, Root | null>()
const MAX_NESTING = 6

/** An inline component (`:include`) is a span, and so is everything the runtime puts in it. */
const isInline = (el: Element) => el.tagName === 'SPAN'

function problemBefore(el: Element, message: string) {
  const box = document.createElement(isInline(el) ? 'span' : 'div')
  const root = createRoot(box)
  roots.set(box, root)
  root.render(<Problem inline={isInline(el)} message={message} />)
  // insertBefore, not prepend: the Workers types declare their own Element#prepend.
  el.insertBefore(box, el.firstChild)
}

/**
 * Component ids from `el` outward. A component reached again through its own output (a TSX page importing a
 * Markdown page that embeds it) would mount forever: each mount has its own loader, so only the DOM remembers.
 */
function enclosing(el: Element): string[] {
  const ids: string[] = []
  for (let at = el.parentElement?.closest<HTMLElement>('[data-myo-component],[data-myo-preview]'); at; at = at.parentElement?.closest<HTMLElement>('[data-myo-component],[data-myo-preview]'))
    ids.push(at.dataset.myoComponent ?? at.dataset.myoPreview ?? '')
  return ids
}

type View = (props: Record<string, unknown>) => ReactNode

/** The component a compiled module exports. */
async function viewOf(url: string): Promise<View> {
  const mod = await import(/* @vite-ignore */ url)
  if (typeof mod.default !== 'function') throw new Error('请默认导出一个 React 组件：export default function …')
  return mod.default
}

function render(el: HTMLElement, View: View, props: Record<string, unknown>, children: string) {
  // Unmounted while loading (the host replaced its HTML): mount nothing.
  if (!el.isConnected || roots.get(el) !== null) return
  const root = createRoot(el)
  roots.set(el, root)
  const inline = isInline(el)
  root.render(<ViewingPage value={pages.get(el) ?? null}><Boundary inline={inline}><Suspense fallback={<Waiting inline={inline} />}>
    <View {...props}>{children.trim() ? <Slot html={children} inline={inline} /> : undefined}</View>
  </Suspense></Boundary></ViewingPage>)
}

/** What a mounted container was made from, to make it again when a page it read changes. */
interface Mount { id: string, props: Record<string, unknown>, children: string, loader: Loader, /** Refreshes started: only the newest may replace it. */ turn: number }
const mounts = new WeakMap<Element, Mount>()

async function mount(el: HTMLElement) {
  const id = el.dataset.myoComponent ?? ''
  pages.set(el, pageAround(el))
  const outer = enclosing(el)
  if (outer.includes(id) || outer.length >= MAX_NESTING) {
    roots.set(el, null)
    problemBefore(el, outer.includes(id) ? '组件循环嵌入了自己' : `组件嵌套超过 ${MAX_NESTING} 层`)
    return
  }
  roots.set(el, null)
  let props: Record<string, unknown> = {}
  try { props = JSON.parse(el.dataset.props || '{}') } catch { /* keep none */ }
  const children = el.innerHTML
  const loader = new Loader()
  mounts.set(el, { id, props, children, loader, turn: 0 })
  try {
    render(el, await viewOf(await loader.page(id)), props, children)
  } catch (e) {
    failed(el, id, e)
  }
}

function failed(el: Element, id: string, e: unknown) {
  console.error(`[myo] component ${id}:`, e)
  if (el.isConnected) problemBefore(el, (e as Error).message)
}

/**
 * Pages changed (null: any may have): mounted components that read one of them are made again, state and all, if
 * what they are made from is really different. The new one is ready before the old one goes. `onRemount` hears of
 * each, with the pages that differ. Page information in use (usePage) is read again too, and keeps their state.
 */
export function refresh(ids: string[] | null, onRemount?: (el: Element, changed: string[]) => void) {
  if (safeMode()) return
  refreshPages(ids)
  for (const el of [...roots.keys()]) {
    const m = mounts.get(el)
    if (m && el.isConnected && (!ids || ids.some(id => m.loader.sources.has(id)))) void remount(el as HTMLElement, m, onRemount)
  }
}

async function remount(el: HTMLElement, m: Mount, onRemount?: (el: Element, changed: string[]) => void) {
  const turn = ++m.turn
  const loader = new Loader()
  const next = await loader.page(m.id).then(viewOf).then(View => ({ View }), (error: unknown) => ({ error }))
  if (m.turn !== turn || mounts.get(el) !== m || !roots.has(el) || !el.isConnected || loader.same(m.loader)) return
  unmountAll(el)
  // unmountAll() unmounts in a microtask; React must take its nodes out before they are replaced.
  await Promise.resolve()
  if (!el.isConnected || roots.has(el)) return
  el.innerHTML = m.children
  roots.set(el, null)
  mounts.set(el, { ...m, loader, turn: 0 })
  if ('error' in next) failed(el, m.id, next.error)
  else render(el, next.View, m.props, m.children)
  onRemount?.(el, [...loader.sources].filter(([id, s]) => m.loader.sources.get(id) !== s).map(([id]) => id))
}

/** Whether `el`, not mounted yet, asks for just what `old` was made from. */
function sameMount(old: Element, el: HTMLElement) {
  const m = mounts.get(old)
  return !!m && old.tagName === el.tagName && m.id === el.dataset.myoComponent && JSON.stringify(m.props) === (el.dataset.props || '{}')
    && m.children === el.innerHTML && pages.get(old)?.id === pageAround(el).id
}

/**
 * Mounts every component container in `container` not nested in another one still to be mounted. When the host has
 * replaced its HTML, a component that is there again unchanged moves over with its state, and the others go: a host
 * calls this after each replacement, and unmountAll() only when it is done.
 */
export function mountAll(container: Element) {
  if (safeMode()) return
  const gone = [...roots.keys()].filter(el => !el.isConnected && owners.get(el) === container)
  for (const el of container.querySelectorAll<HTMLElement>('[data-myo-component]')) {
    // The content of one just replaced by its old self is no longer here.
    if (roots.has(el) || !container.contains(el)) continue
    const outer = el.parentElement?.closest('[data-myo-component]')
    if (outer && container.contains(outer)) continue
    const at = gone.findIndex(old => sameMount(old, el))
    if (at >= 0) {
      const [old] = gone.splice(at, 1)
      // Where it was written may have changed (data-myo-at).
      for (const a of el.attributes) old.setAttribute(a.name, a.value)
      el.replaceWith(old)
      continue
    }
    owners.set(el, container)
    void mount(el)
  }
  drop(el => gone.some(old => old.contains(el)))
}

function drop(which: (el: Element) => boolean) {
  for (const [el, root] of roots) {
    if (!which(el)) continue
    // A mount still loading sees its entry gone and gives up (render()).
    roots.delete(el)
    // Unmounting synchronously inside another root's commit makes React warn.
    if (root) queueMicrotask(() => root.unmount())
  }
}

/** Unmounts the components in `container`, and any whose element is gone (a host replaced its HTML). */
export function unmountAll(container: Element) {
  drop(el => !el.isConnected || container.contains(el))
}

/**
 * The TSX page editor's preview: `source` as typed, its imports resolved like any mount. Returns a cleanup.
 */
export async function preview(el: HTMLElement, source: string): Promise<() => void> {
  unmountAll(el)
  el.replaceChildren()
  if (safeMode()) { el.textContent = '安全模式下不运行组件'; return () => {} }
  const target = document.createElement('div')
  target.dataset.myoPreview = context().page.id
  el.appendChild(target)
  pages.set(target, context().page)
  roots.set(target, null)
  try {
    render(target, await viewOf(await new Loader().module(source, [context().page.id])), {}, '')
  } catch (e) {
    el.replaceChildren()
    problemBefore(el, (e as Error).message)
  }
  return () => unmountAll(el)
}
