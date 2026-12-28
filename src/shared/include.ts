import { propertyNodes, textLines, type PageProperties } from './page-properties'
import { imageSettings } from './gallery'
import { parseMd } from './markdown'

// Page composition on the parsed tree (see docs/specs/2026-12-21-page-components.md):
//   ::include{#id a="x"}  /  :::include{#id a="x"} … :::   embed a page, passing props (and a slot)
//   :include{#id a="x"}  /  :include[label]{#id}           embed a page inline: a one-paragraph Markdown page's
//                                                          text, or a TSX page whose children are the label
//   :param[name]{default="…"}                             a param passed to the page being rendered
//   :prop[name]{default="…"}                              a property of the page being read (shared/page-properties.ts)
//   ::slot  /  :::slot … :::                               the content passed to the page, or the default inside
// Expansion only substitutes: no conditions, loops or expressions. A Markdown page is spliced in place; a TSX
// page becomes a `component` container directive (attributes id, props as JSON) whose children are the slot.

export type { Node } from './markdown'
import type { Node } from './markdown'

export type { ContentModel } from './model'
import { MAX_PAGES, type ContentModel } from './model'
export type IncludeTarget = { model: ContentModel, body: string } | { error: string }
/** Reads a page for the current reader; an error is shown in place of the include. */
export type IncludeLoader = (id: string) => Promise<IncludeTarget>

export interface ExpandOptions {
  /** The page being read, for `:prop`: the outermost one, also inside what it includes. */
  properties?: PageProperties
  load: IncludeLoader
  /** The page being rendered: the root of the include path. */
  root: string
  /** Props of the root page (when it is rendered as a component itself). */
  props?: Record<string, string>
  /** Content passed to the root page's ::slot. */
  slot?: Node[]
  /** Content for `::slot{name="…"}` of the root page, by name (slides: shared/slide-render.ts). */
  slots?: Record<string, Node[]>
  /** Filled with the style pages included anywhere, by id: they leave nothing in the tree (spec: 2026-12-24-css-pages). */
  styles?: Map<string, string>
  /** Show missing props and slots of the root page as labelled placeholders (the admin, reading a template). */
  placeholders?: boolean
  /**
   * Leave the root page's props and slot as markers for the component runtime to fill (a Markdown page imported
   * into TSX): `<span data-myo-param="name" data-default="…">`, the same with `data-myo-prop`, and `<div data-myo-slot>` holding the default content.
   */
  markers?: boolean
  /**
   * Record where content comes from, for marking it on screen: what a template expands to is tagged with its instance
   * (`<page id>.<n>`), and only the root page's own nodes keep their source positions.
   */
  track?: boolean
}

export const MAX_DEPTH = 6
/** Nodes expansion may add in one render, long text counting as several. Each ::slot copies its content, so copies count too. */
export const MAX_NODES = 20_000
/** Characters of text that count as one more node. */
const TEXT_PER_NODE = 100

function countNodes(list: Node[]): number {
  let n = 0
  for (const node of list) n += 1 + Math.floor((typeof node.value === 'string' ? node.value.length : 0) / TEXT_PER_NODE) + (node.children ? countNodes(node.children) : 0)
  return n
}

function dropPositions(list: Node[]) {
  for (const node of list) { delete node.position; if (node.children) dropPositions(node.children) }
}

const attrsOf = (node: Node) => (node.attributes ?? {}) as Record<string, string | null | undefined>
const text = (value: string): Node => ({ type: 'text', value })

/** A warning in place of an include that cannot be expanded; a plain callout, so any renderer shows it. */
export function includeProblem(message: string): Node {
  return { type: 'containerDirective', name: 'callout', attributes: { type: 'warning' }, children: [{ type: 'paragraph', children: [text(message)] }] }
}

/** includeProblem inside a line of text. */
function inlineProblem(message: string): Node {
  return { type: 'textDirective', name: 'span', attributes: { class: 'c-red' }, children: [text(`⚠ ${message}`)] }
}

function placeholder(label: string, block: boolean): Node {
  const span: Node = { type: 'text', value: label, data: { hName: 'span', hProperties: { className: ['prop-placeholder'] } } }
  return block ? { type: 'paragraph', children: [span] } : span
}

/** The label text of `:param[name]` or `:prop[name]`. */
function labelOf(node: Node) {
  return (node.children ?? []).map(c => typeof c.value === 'string' ? c.value : '').join('').trim()
}

/** Props written on an include: every attribute but the id and class. */
export function includeProps(node: Node): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrsOf(node))) if (k !== 'id' && k !== 'class' && typeof v === 'string') out[k] = v
  return out
}

/** Children of `:::include` or `:::slot`, without a `[label]` paragraph remark-directive may have put first. */
export function slotChildren(node: Node) {
  if (node.type !== 'containerDirective') return []
  const kids = node.children ?? []
  const first = kids[0]
  return first?.data && (first.data as Record<string, unknown>).directiveLabel ? kids.slice(1) : kids
}

/** Whether a picture stands to the side in these paragraphs. Other blocks keep theirs in. */
const hasFloat = (list: Node[]): boolean => list.some(n =>
  n.type === 'image' || n.type === 'imageReference' ? !!n.attributes && imageSettings(attrsOf(n)).align !== 'center'
    : (n.type === 'paragraph' || n.type === 'link') && hasFloat(n.children ?? []))

const isOneParagraph = (body: Node[]) => body.length === 1 && body[0].type === 'paragraph'

/** Whether a Markdown page can be embedded inline. */
export const fitsInline = (md: string) => isOneParagraph(parseMd(md).children ?? [])

interface Ctx {
  props: Record<string, string>
  slot: Node[] | undefined
  slots?: Record<string, Node[]>
  path: string[]
  placeholders: boolean
  markers: boolean
}

/**
 * Expand the includes, props and slots of a parsed body. Returns a new tree; the input is not modified.
 * MAX_PAGES and MAX_NODES are for the whole render.
 */
export async function expandTree(tree: Node, opts: ExpandOptions): Promise<Node> {
  let room = MAX_NODES
  /** Spend room for `list`; false when it does not fit. */
  const fits = (list: Node[]) => (room -= countNodes(list)) >= 0
  const cache = new Map<string, Promise<IncludeTarget>>()
  const instances = new Map<string, number>()
  const load = (id: string) => {
    if (!cache.has(id)) cache.set(id, opts.load(id).catch(() => ({ error: '页面加载失败' })))
    return cache.get(id)!
  }

  async function nodes(list: Node[], ctx: Ctx): Promise<Node[]> {
    const out: Node[] = []
    for (const node of list) out.push(...await one(node, ctx))
    return out
  }

  async function one(node: Node, ctx: Ctx): Promise<Node[]> {
    if (node.type === 'textDirective' && (node.name === 'param' || node.name === 'prop')) {
      const name = labelOf(node)
      // Without [name] it is ordinary text.
      if (!name) return [node]
      const fallback = attrsOf(node).default
      // Whose page is being read is not known yet at any depth; what an include passes is.
      if (node.name === 'prop' ? opts.markers : ctx.markers) {
        return [{ type: 'text', value: fallback ?? '', data: { hName: 'span', hProperties: { [node.name === 'prop' ? 'dataMyoProp' : 'dataMyoParam']: name, ...(typeof fallback === 'string' ? { dataDefault: fallback } : {}) } } }]
      }
      const passed = ctx.props[name]
      const value = node.name === 'prop' ? opts.properties && propertyNodes(opts.properties, name) : passed === undefined ? null : textLines(passed)
      if (value?.length) return value
      if (typeof fallback === 'string') return textLines(fallback)
      // A property left empty is just empty; only one the page does not have is worth pointing out.
      return ctx.placeholders && !value ? [placeholder(name, false)] : []
    }
    if ((node.type === 'leafDirective' || node.type === 'containerDirective') && node.name === 'slot') {
      // `:::slot` holds the default content, which belongs to the template: its props and includes resolve here.
      const fallback = slotChildren(node)
      if (ctx.markers) return [{ type: 'paragraph', children: await nodes(fallback, ctx), data: { hName: 'div', hProperties: { dataMyoSlot: '' } } }]
      // An include wrapped around nothing passes nothing. The default is expanded only when it is shown.
      const name = attrsOf(node).name
      const given = name && name !== 'default' ? ctx.slots?.[name] : ctx.slot
      if (!given?.length && fallback.length) return nodes(fallback, ctx)
      if (given) return fits(given) ? structuredClone(given) : [includeProblem('嵌入内容过多，后面的部分没有展开')]
      return ctx.placeholders ? [placeholder('slot', true)] : []
    }
    if ((node.type === 'leafDirective' || node.type === 'containerDirective' || node.type === 'textDirective') && node.name === 'include') {
      return include(node, ctx)
    }
    if (!node.children || node.type === 'code' || node.type === 'inlineCode') return [node]
    return [{ ...node, children: await nodes(node.children, ctx) }]
  }

  async function include(node: Node, ctx: Ctx): Promise<Node[]> {
    const inline = node.type === 'textDirective'
    const problem = (message: string) => [inline ? inlineProblem(message) : includeProblem(message)]
    const id = attrsOf(node).id
    if (!id) return problem(inline ? '嵌入缺少页面 ID：写成 :include{#页面ID}' : '嵌入缺少页面 ID：写成 ::include{#页面ID}')
    if (ctx.path.includes(id)) return problem('循环嵌入：页面嵌入了自己')
    if (ctx.path.length > MAX_DEPTH) return problem(`嵌入超过 ${MAX_DEPTH} 层`)
    if (!cache.has(id) && cache.size >= MAX_PAGES) return problem(`一个页面最多嵌入 ${MAX_PAGES} 个不同的页面`)
    // Once full, stop here: parsing what cannot be shown anyway would still cost, include after include.
    if (room < 0) return problem('嵌入内容过多，后面的部分没有展开')
    const props = includeProps(node)
    // The slot belongs to the including page: its props, slots and includes resolve there first.
    const slot = await nodes(inline ? node.children ?? [] : slotChildren(node), ctx)
    const target = await load(id)
    if ('error' in target) return problem(target.error)
    if (target.model === 'css') {
      if (slot.length) return problem('样式页不能包住正文：写成 ::include{#样式页ID}')
      opts.styles?.set(id, target.body)
      return []
    }
    if (target.model === 'tsx') {
      return [{ type: inline ? 'textDirective' : 'containerDirective', name: 'component', attributes: { id, props: JSON.stringify(props) }, children: slot, ...(opts.track ? { position: node.position } : {}) }]
    }
    if (target.model === 'canvas') return problem('白板不能嵌入其他页面')
    if (target.model === 'slides') return problem('幻灯片不能嵌入其他页面')
    let body = parseMd(target.body).children ?? []
    if (inline) {
      // Inline, a page can only be a run of text: its single paragraph, unwrapped.
      if (!isOneParagraph(body)) return problem('行内嵌入的页面只能有一段文字')
      body = body[0].children ?? []
    }
    if (!fits(body)) return problem('嵌入内容过多，后面的部分没有展开')
    if (opts.track) dropPositions(body)
    const n = (instances.get(id) ?? 0) + 1
    instances.set(id, n)
    const out = await nodes(body, { props, slot: node.type === 'containerDirective' ? slot : undefined, path: [...ctx.path, id], placeholders: false, markers: false })
    // The page spliced in has no box of its own to hold a picture beside its text, so that picture ends with it.
    if (!inline && hasFloat(out)) out.push({ type: 'leafDirective', name: 'clear', attributes: {}, children: [] })
    return opts.track ? out.map(x => ({ ...x, from: [...(x.from as string[] | undefined ?? []), `${id}.${n}`] })) : out
  }

  const root = structuredClone(tree)
  root.children = await nodes(root.children ?? [], {
    props: opts.props ?? {}, slot: opts.slot, slots: opts.slots, path: [opts.root], placeholders: !!opts.placeholders, markers: !!opts.markers,
  })
  return root
}

/** Whether a body uses any composition syntax; most bodies skip expansion entirely. */
export function composes(md: string) {
  // remark reads a directive right after a word too ("A:param[x]"), so no boundary before the colon.
  return /:(include|param|prop|slot)\b/.test(md)
}

/** An include as written, for the editor: its colons, the page it names, its props and its `[label]`. */
export interface IncludeParts {
  /** One: inline; two: on its own; three or more: around content. */
  colons: string
  /** The page id. */
  ref: string
  props: Record<string, string>
  /** `:include[label]`: the inline content passed, as written. */
  label: string | null
}

/** Matches the head of an include written in a line (inline, leaf or a container's opening). */
export const INCLUDE_HEAD_RE = /(?<![:\w])(:+)include(?:\[([^\]\n]*)\])?\{[^}\n]*\}/g

/** Page ids the includes of a body name, wherever they are written. Reads heads only, so it may name one inside a code block. */
export const includedIds = (md: string) =>
  [...new Set([...md.matchAll(INCLUDE_HEAD_RE)].flatMap(m => /[{\s]#([^\s}]+)/.exec(m[0])?.[1] ?? []))]

/** The parts of one include head (`::include{#a b="c"}`), parsed as the renderer parses it. */
export function parseInclude(text: string): IncludeParts | null {
  const head = /^(:+)include(?:\[([^\]\n]*)\])?\{/.exec(text)
  if (!head) return null
  let found: Node | undefined
  const visit = (n: Node) => { if (!found && n.name === 'include' && n.type.endsWith('Directive')) found = n; else n.children?.forEach(visit) }
  visit(parseMd(text))
  const ref = found && attrsOf(found).id
  if (!found || !ref) return null
  return { colons: head[1], ref, props: includeProps(found), label: head[2] ?? null }
}

/** An attribute value as written: a directive's head is one line and ends at the first `}`, so both are character references. */
export function quote(value: string) {
  const v = value.replace(/&(?=#?\w+;)/g, '&amp;').replace(/\r?\n/g, '&#10;').replace(/\}/g, '&#125;')
  return v.includes('"') && !v.includes("'") ? `'${v}'` : `"${v.replace(/"/g, '&quot;')}"`
}

/** An include head written back; props with empty values are left out. */
export function formatInclude(p: IncludeParts): string {
  const attrs = [`#${p.ref}`, ...Object.entries(p.props).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${quote(v)}`)]
  return `${p.colons}include${p.label !== null ? `[${p.label}]` : ''}{${attrs.join(' ')}}`
}
