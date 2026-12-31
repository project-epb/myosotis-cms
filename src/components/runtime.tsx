// The component runtime (spec: 2026-12-21-page-components). It mounts TSX pages straight into the page that
// embeds them: no iframe. Shared by the admin, the public site and share pages; built into
// public/myo-components/ with React and the myo:* modules as sibling ES modules, so every component, and
// every esm.sh package mapped through the page's import map, uses this one React.
import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { init as lexerReady, parse as parseImports } from 'es-module-lexer'
import { api, context, credential, safeMode, type MyoContext } from './context'
import { ViewingPage, forgetFailed, refreshPages, useViewingPage } from './pages'
import { MAX_PAGES } from '../shared/model'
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

/** Whether a source may name Tailwind classes: without `class` anywhere it has nothing to put them on. */
const namesClasses = (source: string) => /class/i.test(source)
/** Tailwind only loads once a component names classes. */
const loadTailwind = () => import('./tailwind')

/**
 * Loads pages as modules for one mount. Each mount gets its own loader, so a page edited since the last mount is
 * read again; within a mount a page imported twice is one module.
 */
class Loader {
  private modules = new Map<string, Promise<string>>()
  /** Every page asked for, with what it is made from; for one that could not be read, why. */
  readonly sources = new Map<string, string>()
  /** Every TSX source compiled, to find class names in. */
  private written: string[] = []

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
    if (!this.modules.has(id) && this.modules.size >= MAX_PAGES) return Promise.reject(new Error(`一个组件最多导入 ${MAX_PAGES} 个不同的页面，被导入的页面再导入的也算`))
    if (!this.modules.has(id)) this.modules.set(id, this.read(id).then(p => p.model === 'tsx'
      ? this.module(p.source, [...stack, id])
      : blob(`import { markdownPage } from ${JSON.stringify(BASE + 'runtime.js')}\nexport default markdownPage(${JSON.stringify(p.html)}, ${JSON.stringify(p.css ?? '')}, ${JSON.stringify(p.cssPages ?? '')})`)))
    return this.modules.get(id)!
  }

  /** A blob URL for TSX source, its imports resolved: React, myo:* modules, other pages and https:// URLs. */
  async module(source: string, stack: string[]): Promise<string> {
    this.written.push(source)
    // Ahead of view(), which reports a failure.
    if (namesClasses(source)) loadTailwind().catch(() => {})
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

  /** The component that the module at `url`, made by this loader, exports; once the styles of its classes are in place. */
  async view(url: string): Promise<View> {
    const [mod] = await Promise.all([import(/* @vite-ignore */ url), this.style()])
    if (typeof mod.default !== 'function') throw new Error('请默认导出一个 React 组件：export default function …')
    return mod.default
  }

  private async style() {
    if (!this.written.some(namesClasses)) return
    try {
      await (await loadTailwind()).addClasses(this.written)
    } catch (e) {
      console.error('[myo] Tailwind 样式没有生成，组件照常运行：', e)
    }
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
    const latest = useRef(own)
    latest.current = own
    const ref = useRef<HTMLDivElement>(null)
    const [slot, setSlot] = useState<Element | null>(null)
    const values = JSON.stringify(props)
    const filled = children !== undefined && children !== null && children !== false
    useLayoutEffect(() => {
      const el = ref.current!
      el.innerHTML = html
      for (const a of el.querySelectorAll('a[href^="myo:page/"]')) a.setAttribute('href', pageHref(a.getAttribute('href')!))
      const params = JSON.parse(values) as Record<string, unknown>
      for (const span of el.querySelectorAll<HTMLElement>('[data-myo-param]')) {
        const v = params[span.dataset.myoParam!]
        fill(span, v === undefined || v === null ? [] : [String(v)])
      }
      // Before mounting: components take the content they wrap as it is then.
      fillProperties(el, latest.current)
      const target = el.querySelector('[data-myo-slot]')
      // Before mounting, so components in the unused default never run.
      if (filled) {
        target?.replaceChildren()
        target?.setAttribute('data-myo-filled', '')
      }
      setSlot(target)
      mountAll(el)
      return () => unmountAll(el)
    }, [values, filled])
    // Apart from the above, which starts over: a changed property must not reset the components in here.
    useLayoutEffect(() => fillProperties(ref.current!, own), [own])
    return <>{css && <style>{css}</style>}<div ref={ref} data-myo-body="" data-myo-css={cssPages || undefined} className="prose prose-myo max-w-none" />{slot && filled ? createPortal(children, slot) : null}</>
  }
}

/** Shows `value` in a marker, or its default when there is none. */
function fill(span: HTMLElement, value: (string | Node)[]) {
  span.style.whiteSpace = 'pre-line' // A value's line breaks show.
  span.replaceChildren(...value.length ? value : [span.dataset.default ?? ''])
}

function fillProperties(el: Element, own: string) {
  const properties = JSON.parse(own) as Record<string, unknown> | null
  for (const span of el.querySelectorAll<HTMLElement>('[data-myo-prop]')) fill(span, propertyValue(properties?.[span.dataset.myoProp!]))
}

/** A property as useViewingPage() gives it, shown as `:prop` shows it elsewhere (shared/page-properties.ts). */
function propertyValue(v: unknown): (string | Node)[] {
  if (Array.isArray(v)) return v.map(propertyValue).filter(x => x.length).flatMap((x, i) => i ? ['、', ...x] : x)
  if (v === undefined || v === null || v === false || v === '') return []
  if (v === true) return ['✓']
  const link = (url: string, text: string) => Object.assign(document.createElement('a'), { href: url, textContent: text })
  if (typeof v === 'object') {
    const o = v as { id?: string, title?: string, url?: string, name?: string, mime?: string, start?: string, end?: string }
    if (o.url) return [o.mime?.startsWith('image/') ? Object.assign(document.createElement('img'), { src: o.url, alt: '' }) : link(o.url, o.name ?? o.url)]
    if (o.id) return [link(context().pageHref + encodeURIComponent(o.id), o.title || '未命名')]
    return o.start ? [o.end ? `${o.start} → ${o.end}` : o.start] : []
  }
  const text = String(v)
  return [/^https?:\/\/\S+$/.test(text) ? link(text, text) : text]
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
  return <>
    <Tag ref={ref as never} data-myo-body="" style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />
    {html.includes('data-myo-prop=') && <SlotProperties of={ref} />}
  </>
}

/** Fills the `:prop` markers in a slot: `html` has them as they were when the component was mounted. */
function SlotProperties({ of }: { of: RefObject<HTMLElement | null> }) {
  const own = JSON.stringify(useViewingPage().properties)
  useLayoutEffect(() => fillProperties(of.current!, own), [of, own])
  return null
}

/** Error boxes on screen, to try again once what failed can be read. */
const broken = new Set<Boundary>()

function retryBroken() {
  for (const b of broken) b.setState({ error: null })
  broken.clear()
}

class Boundary extends Component<{ children: ReactNode, inline: boolean }, { error: unknown }> {
  state = { error: null as unknown }
  componentDidCatch() { broken.add(this) }
  componentWillUnmount() { broken.delete(this) }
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
/** The container each was mounted for (mountAll), and its place among those there. */
const owners = new WeakMap<Element, { container: Element, place: number }>()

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

/** A slide's layout gets the slots by name as props (shared/slide-render.ts). An unnamed marker is a Markdown page's own `::slot`. */
function namedSlots(html: string): { named: Record<string, ReactNode>, rest: string } {
  const named: Record<string, ReactNode> = {}
  if (!html.includes('data-myo-slot="')) return { named, rest: html }
  const holder = document.createElement('template')
  holder.innerHTML = html
  for (const el of [...holder.content.children]) {
    const name = (el as HTMLElement).dataset?.myoSlot
    if (!name) continue
    named[name] = <Slot html={el.innerHTML} inline={false} />
    el.remove()
  }
  return { named, rest: holder.innerHTML }
}

function render(el: HTMLElement, View: View, props: Record<string, unknown>, children: string) {
  // Unmounted while loading: mount nothing.
  if (roots.get(el) !== null) return
  // The host has replaced its HTML and not called mountAll() yet. Forgotten, so that it is mounted afresh there:
  // moved over as it is, it would stay empty.
  if (!el.isConnected) { roots.delete(el); return }
  const root = createRoot(el)
  roots.set(el, root)
  const inline = isInline(el)
  const slots = namedSlots(children)
  root.render(<ViewingPage value={pages.get(el) ?? null}><Boundary inline={inline}><Suspense fallback={<Waiting inline={inline} />}>
    <View {...props} {...slots.named}>{slots.rest.trim() ? <Slot html={slots.rest} inline={inline} /> : undefined}</View>
  </Suspense></Boundary></ViewingPage>)
}

/** What a mounted container was made from, to make it again when a page it read changes. */
interface Mount { id: string, props: Record<string, unknown>, children: string, loader: Loader, /** Refreshes started: only the newest may replace it. */ turn: number }
const mounts = new WeakMap<Element, Mount>()

async function mount(el: HTMLElement) {
  const id = el.dataset.myoComponent ?? ''
  pages.set(el, pageAround(el))
  if (forgetFailed()) retryBroken()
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
    render(el, await loader.view(await loader.page(id)), props, children)
  } catch (e) {
    failed(el, id, e)
  }
}

function failed(el: Element, id: string, e: unknown) {
  console.error(`[myo] component ${id}:`, e)
  if (el.isConnected) problemBefore(el, (e as Error).message)
  else roots.delete(el) // As in render().
}

/**
 * Pages changed (null: any may have): mounted components that read one of them are made again, state and all, if
 * what they are made from is really different. The new one is ready before the old one goes. `onRemount` hears of
 * each, with the pages that differ. Page information in use (usePage) is read again whatever changed, and keeps their state.
 */
export function refresh(ids: string[] | null, onRemount?: (el: Element, changed: string[]) => void) {
  if (safeMode()) return
  // Whether or not something is known to have failed: React shows an error box a while after the request failed, and a
  // mount in between has forgotten the failure by then.
  forgetFailed()
  retryBroken()
  refreshPages()
  for (const el of [...roots.keys()]) {
    const m = mounts.get(el)
    if (m && el.isConnected && (!ids || ids.some(id => m.loader.sources.has(id)))) void remount(el as HTMLElement, m, onRemount)
  }
}

async function remount(el: HTMLElement, m: Mount, onRemount?: (el: Element, changed: string[]) => void) {
  const turn = ++m.turn
  const loader = new Loader()
  const next = await loader.page(m.id).then(url => loader.view(url)).then(View => ({ View }), (error: unknown) => ({ error }))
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

/** Where content was written (shared/markdown.ts), which any edit above it changes. */
const PLACE = ['data-myo-at', 'data-myo-from']
const unplaced = (html: string) => html.replace(/ data-myo-(at|from)="[^"]*"/g, '')

/** Whether `el`, not mounted yet, asks for just what `old` was made from. */
function sameMount(old: Element, el: HTMLElement) {
  const m = mounts.get(old)
  return !!m && old.tagName === el.tagName && m.id === el.dataset.myoComponent && JSON.stringify(m.props) === (el.dataset.props || '{}')
    && unplaced(m.children) === unplaced(el.innerHTML) && pages.get(old)?.id === pageAround(el).id
}

/** Puts `old`, mounted, where `el` is. Where it and the content passed to it were written may have changed. */
function moveOver(old: Element, el: HTMLElement) {
  for (const a of el.attributes) old.setAttribute(a.name, a.value)
  mounts.get(old)!.children = el.innerHTML
  const placed = PLACE.map(a => `[${a}]`).join()
  const now = el.querySelectorAll(placed), then = old.querySelectorAll(placed)
  // A component may show only some of its content, or none; then there is no telling which is which.
  if (now.length === then.length) then.forEach((x, i) => PLACE.forEach(a => {
    const v = now[i].getAttribute(a)
    if (v !== null) x.setAttribute(a, v)
  }))
  el.dispatchEvent(new CustomEvent('myo-moved', { detail: old }))
  el.replaceWith(old)
}

/** The content passed to `el`, which the host left in the page, is the same but was written elsewhere now. */
export function stay(el: Element, content: string) {
  const m = mounts.get(el)
  if (m) m.children = content
}

/**
 * Mounts every component container in `container` not nested in another one still to be mounted. When the host has
 * replaced some of its HTML, a component that is there again unchanged moves over with its state, and the others go: a
 * host calls this after each replacement, and unmountAll() only when it is done.
 */
export function mountAll(container: Element) {
  if (safeMode()) return
  // In the order they stood in: of several identical ones, each keeps its own state. `roots` is not in that order.
  const gone = [...roots.keys()].filter(el => !el.isConnected && owners.get(el)?.container === container)
    .sort((a, b) => owners.get(a)!.place - owners.get(b)!.place)
  let place = 0
  for (const el of container.querySelectorAll<HTMLElement>('[data-myo-component]')) {
    // The content of one just replaced by its old self is no longer here.
    if (!container.contains(el)) continue
    if (roots.has(el)) {
      if (owners.get(el)?.container === container) owners.set(el, { container, place: place++ })
      continue
    }
    const outer = el.parentElement?.closest('[data-myo-component]')
    if (outer && container.contains(outer)) continue
    const at = gone.findIndex(old => sameMount(old, el))
    if (at >= 0) {
      const [old] = gone.splice(at, 1)
      moveOver(old, el)
      owners.set(old, { container, place: place++ })
      continue
    }
    owners.set(el, { container, place: place++ })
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
 * The TSX page editor's preview: `source` of page `id` as typed, its imports resolved like any mount. The page being read
 * (context) may be another one, as if it were embedded there. Returns a cleanup.
 */
export async function preview(el: HTMLElement, source: string, id: string): Promise<() => void> {
  unmountAll(el)
  el.replaceChildren()
  if (safeMode()) { el.textContent = '安全模式下不运行组件'; return () => {} }
  const target = document.createElement('div')
  target.dataset.myoPreview = id
  el.appendChild(target)
  pages.set(target, context().page)
  roots.set(target, null)
  try {
    const loader = new Loader()
    render(target, await loader.view(await loader.module(source, [id])), {}, '')
  } catch (e) {
    target.replaceChildren()
    if (target.isConnected) problemBefore(target, (e as Error).message)
  }
  // Only its own: a newer preview may already be in `el`.
  return () => unmountAll(target)
}
