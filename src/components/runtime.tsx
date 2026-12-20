// The component runtime (spec: 2026-12-21-page-components). It mounts TSX pages straight into the page that
// embeds them: no iframe. Shared by the admin, the public site and share pages; built into
// public/myo-components/ with React and the myocms:* modules as sibling ES modules, so every component, and
// every esm.sh package mapped through the page's import map, uses this one React.
import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { context, safeMode } from './context'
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
  'myocms:site': 'site.js',
  'myocms:current-page': 'current-page.js',
  'myocms:query': 'query.js',
}

/** The import map a host page puts in its <head>, so packages importing bare `react` share this React. */
export const IMPORT_MAP = { imports: Object.fromEntries(Object.entries(BUILTIN).filter(([k]) => !k.startsWith('myocms:')).map(([k, v]) => [k, BASE + v])) }

type Loaded = { model: 'tsx', source: string, title: string } | { model: 'markdown', html: string, title: string }

async function fetchPage(id: string): Promise<Loaded> {
  const share = context().share
  const res = await fetch(`/api/code/${encodeURIComponent(id)}${share ? `?share=${encodeURIComponent(share)}` : ''}`, { credentials: 'same-origin' })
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

const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\2/g

/**
 * Loads pages as modules for one mount. Each mount gets its own loader, so a page edited since the last mount is
 * read again; within a mount a page imported twice is one module.
 */
class Loader {
  private modules = new Map<string, Promise<string>>()

  /** A blob URL for page `id` as an ES module. `stack` is the import chain, to report cycles. */
  page(id: string, stack: string[] = []): Promise<string> {
    if (stack.includes(id)) return Promise.reject(new Error('组件循环导入了自己'))
    if (!this.modules.has(id)) this.modules.set(id, fetchPage(id).then(p => p.model === 'tsx'
      ? this.module(p.source, [...stack, id])
      : blob(`import { markdownPage } from ${JSON.stringify(BASE + 'runtime.js')}\nexport default markdownPage(${JSON.stringify(p.html)})`)))
    return this.modules.get(id)!
  }

  /** A blob URL for TSX source, its imports resolved: React, myocms:* modules, other pages and https:// URLs. */
  async module(source: string, stack: string[]): Promise<string> {
    const code = await compile(source)
    const specs = new Set([...code.matchAll(SPECIFIER)].map(m => m[3]))
    const resolved = new Map<string, string>()
    for (const spec of specs) resolved.set(spec, await this.resolve(spec, stack))
    return blob(code.replace(SPECIFIER, (all, head: string, q: string, spec: string) => head + q + (resolved.get(spec) ?? spec) + q))
  }

  private resolve(spec: string, stack: string[]): Promise<string> | string {
    if (BUILTIN[spec]) return BASE + BUILTIN[spec]
    const page = /^myocms:pages\/([\w-]{1,64})$/.exec(spec)
    if (page) return this.page(page[1], stack)
    if (/^https?:\/\//.test(spec)) return spec
    if (spec.startsWith('myocms:')) throw new Error(`没有这个模块：${spec}`)
    throw new Error(`不能导入「${spec}」：只支持 react、react-dom、myocms:* 和 https:// 地址`)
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
 * A Markdown page imported into TSX. Its own props and slot arrive as markers (shared/include.ts): props fill the
 * `data-myo-prop` spans, children go into the `data-myo-slot`.
 */
export function markdownPage(html: string) {
  return function MarkdownPage({ children, ...props }: Record<string, unknown> & { children?: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null)
    const [slot, setSlot] = useState<Element | null>(null)
    const values = JSON.stringify(props)
    useLayoutEffect(() => {
      const el = ref.current!
      el.innerHTML = html
      for (const a of el.querySelectorAll('a[href^="myo:page/"]')) a.setAttribute('href', pageHref(a.getAttribute('href')!))
      const p = JSON.parse(values) as Record<string, unknown>
      for (const span of el.querySelectorAll<HTMLElement>('[data-myo-prop]')) {
        const v = p[span.dataset.myoProp!]
        span.textContent = v === undefined || v === null ? span.dataset.default ?? '' : String(v)
      }
      setSlot(el.querySelector('[data-myo-slot]'))
      mountAll(el)
      return () => unmountAll(el)
    }, [values])
    return <><div ref={ref} className="prose prose-myo max-w-none" />{slot && children !== undefined ? createPortal(children, slot) : null}</>
  }
}

/** Content passed to a component from Markdown (`:::include`), already rendered; may hold more components. */
function Slot({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    mountAll(el)
    return () => unmountAll(el)
  }, [html])
  return <div ref={ref} style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />
}

class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError(error: unknown) { return { error } }
  render() {
    if (this.state.error) return <Problem message={String((this.state.error as Error)?.message ?? this.state.error)} />
    return this.props.children
  }
}

function Problem({ message }: { message: string }) {
  return <div className="myo-component-error" style={{ font: '13px/1.5 system-ui, sans-serif', color: '#b4442c', border: '1px dashed #d9a08f', borderRadius: 6, padding: '6px 10px', whiteSpace: 'pre-wrap' }}>组件出错：{message}</div>
}

// ---- mounting ----

const roots = new Map<Element, Root>()

function problemBefore(el: Element, message: string) {
  const box = document.createElement('div')
  createRoot(box).render(<Problem message={message} />)
  // insertBefore, not prepend: the Workers types declare their own Element#prepend.
  el.insertBefore(box, el.firstChild)
}

/** Mounts the default export of a compiled module into `el`. */
async function render(el: HTMLElement, url: string, props: Record<string, unknown>, children: string) {
  const mod = await import(/* @vite-ignore */ url)
  const View = mod.default
  if (typeof View !== 'function') throw new Error('请默认导出一个 React 组件：export default function …')
  const root = createRoot(el)
  roots.set(el, root)
  root.render(<Boundary><View {...props}>{children.trim() ? <Slot html={children} /> : undefined}</View></Boundary>)
}

async function mount(el: HTMLElement) {
  roots.set(el, null as unknown as Root)
  const id = el.dataset.myoComponent ?? ''
  let props: Record<string, unknown> = {}
  try { props = JSON.parse(el.dataset.props || '{}') } catch { /* keep none */ }
  const children = el.innerHTML
  try {
    await render(el, await new Loader().page(id), props, children)
  } catch (e) {
    roots.delete(el)
    problemBefore(el, (e as Error).message)
  }
}

/** Mounts every component container in `container` not nested in another one still to be mounted. */
export function mountAll(container: Element) {
  if (safeMode()) return
  for (const el of container.querySelectorAll<HTMLElement>('[data-myo-component]')) {
    if (roots.has(el)) continue
    const outer = el.parentElement?.closest('[data-myo-component]')
    if (outer && container.contains(outer)) continue
    void mount(el)
  }
}

/** Unmounts the components in `container`, and any whose element is gone (a host replaced its HTML). */
export function unmountAll(container: Element) {
  for (const [el, root] of roots) {
    if (el.isConnected && !container.contains(el)) continue
    roots.delete(el)
    // Unmounting synchronously inside another root's commit makes React warn.
    if (root) queueMicrotask(() => root.unmount())
  }
}

/**
 * The TSX page editor's preview: `source` as typed, its imports resolved like any mount. Returns a cleanup.
 */
export async function preview(el: HTMLElement, source: string): Promise<() => void> {
  unmountAll(el)
  el.replaceChildren()
  if (safeMode()) { el.textContent = '安全模式下不运行组件'; return () => {} }
  const target = document.createElement('div')
  el.appendChild(target)
  try {
    await render(target, await new Loader().module(source, [context().page.id]), {}, '')
  } catch (e) {
    el.replaceChildren()
    problemBefore(el, (e as Error).message)
  }
  return () => unmountAll(el)
}
