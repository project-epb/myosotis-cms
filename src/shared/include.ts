import { includeRef, parseMd } from './markdown'

// Page composition on the parsed tree (see docs/specs/2026-12-21-page-components.md):
//   ::include{#id a="x"}  /  :::include{#id a="x"} … :::   embed a page, passing props (and a slot)
//   :include{#id a="x"}  /  :include[label]{#id}           embed a page inline: a one-paragraph Markdown page's
//                                                          text, or a TSX page whose children are the label
//   :prop[name]{default="…"}                              a prop of the page being rendered
//   ::slot                                                 the content passed to the page
// Expansion only substitutes: no conditions, loops or expressions. A Markdown page is spliced in place; a TSX
// page becomes a `component` container directive (attributes id, props as JSON) whose children are the slot.

export type { Node } from './markdown'
import type { Node } from './markdown'

export type ContentModel = 'markdown' | 'tsx'
/** `id` is the page's id, also when the include named it by slug. */
export type IncludeTarget = { id: string, model: ContentModel, body: string } | { error: string }
/** Reads a page, named by id or slug, for the current reader; an error is shown in place of the include. */
export type IncludeLoader = (id: string) => Promise<IncludeTarget>

export interface ExpandOptions {
  load: IncludeLoader
  /** The page being rendered: the root of the include path. */
  root: string
  /** Props of the root page (when it is rendered as a component itself). */
  props?: Record<string, string>
  /** Content passed to the root page's ::slot. */
  slot?: Node[]
  /** Show missing props and slots of the root page as labelled placeholders (the admin, reading a template). */
  placeholders?: boolean
  /**
   * Leave the root page's props and slot as markers for the component runtime to fill (a Markdown page imported
   * into TSX): `<span data-myo-prop="name" data-default="…">` and `<div data-myo-slot>`.
   */
  markers?: boolean
}

export const MAX_DEPTH = 6
export const MAX_EXPANSIONS = 32
/** Nodes expansion may add in one render. Each ::slot copies its content, so copies count too. */
export const MAX_NODES = 20_000

function countNodes(list: Node[]): number {
  let n = 0
  for (const node of list) n += 1 + (node.children ? countNodes(node.children) : 0)
  return n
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

/** The label text of `:prop[name]`. */
function labelOf(node: Node) {
  return (node.children ?? []).map(c => typeof c.value === 'string' ? c.value : '').join('').trim()
}

/** Props written on an include: every attribute but the id and class. */
export function includeProps(node: Node): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrsOf(node))) if (k !== 'id' && k !== 'class' && typeof v === 'string') out[k] = v
  return out
}

/** Children of `:::include`, without a `[label]` paragraph remark-directive may have put first. */
function slotChildren(node: Node) {
  if (node.type !== 'containerDirective') return []
  const kids = node.children ?? []
  const first = kids[0]
  return first?.data && (first.data as Record<string, unknown>).directiveLabel ? kids.slice(1) : kids
}

interface Ctx {
  props: Record<string, string>
  slot: Node[] | undefined
  path: string[]
  placeholders: boolean
  markers: boolean
}

/**
 * Expand the includes, props and slots of a parsed body. Returns a new tree; the input is not modified.
 * Each include costs one expansion out of MAX_EXPANSIONS for the whole render.
 */
export async function expandTree(tree: Node, opts: ExpandOptions): Promise<Node> {
  let budget = MAX_EXPANSIONS
  let room = MAX_NODES
  /** Spend room for `list`; false when it does not fit. */
  const fits = (list: Node[]) => (room -= countNodes(list)) >= 0
  const cache = new Map<string, Promise<IncludeTarget>>()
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
    if (node.type === 'textDirective' && node.name === 'prop') {
      const name = labelOf(node)
      // A bare `:prop` (no [name]) is ordinary text, as before this syntax existed.
      if (!name) return [node]
      if (ctx.markers) {
        const fallback = attrsOf(node).default
        return [{ type: 'text', value: fallback ?? '', data: { hName: 'span', hProperties: { dataMyoProp: name, ...(typeof fallback === 'string' ? { dataDefault: fallback } : {}) } } }]
      }
      const value = ctx.props[name] ?? attrsOf(node).default
      if (typeof value === 'string') return [text(value)]
      return ctx.placeholders ? [placeholder(name, false)] : []
    }
    if (node.type === 'leafDirective' && node.name === 'slot') {
      if (ctx.markers) return [{ type: 'paragraph', children: [], data: { hName: 'div', hProperties: { dataMyoSlot: '' } } }]
      if (ctx.slot) return fits(ctx.slot) ? structuredClone(ctx.slot) : [includeProblem('嵌入内容过多，后面的部分没有展开')]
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
    const id = includeRef(node)
    if (!id) return problem(inline ? '嵌入缺少页面 ID：写成 :include{#页面ID}' : '嵌入缺少页面 ID：写成 ::include{#页面ID}')
    if (ctx.path.includes(id)) return problem('循环嵌入：页面嵌入了自己')
    if (ctx.path.length > MAX_DEPTH) return problem(`嵌入超过 ${MAX_DEPTH} 层`)
    if (--budget < 0) return problem(`一个页面最多展开 ${MAX_EXPANSIONS} 次嵌入`)
    const props = includeProps(node)
    // The slot belongs to the including page: its props, slots and includes resolve there first.
    const slot = await nodes(inline ? node.children ?? [] : slotChildren(node), ctx)
    const target = await load(id)
    if ('error' in target) return problem(target.error)
    if (target.id !== id && ctx.path.includes(target.id)) return problem('循环嵌入：页面嵌入了自己')
    if (target.model === 'tsx') {
      return [{ type: inline ? 'textDirective' : 'containerDirective', name: 'component', attributes: { id: target.id, props: JSON.stringify(props) }, children: slot }]
    }
    let body = parseMd(target.body).children ?? []
    if (inline) {
      // Inline, a page can only be a run of text: its single paragraph, unwrapped.
      if (body.length !== 1 || body[0].type !== 'paragraph') return problem('行内嵌入的页面只能有一段文字')
      body = body[0].children ?? []
    }
    if (!fits(body)) return problem('嵌入内容过多，后面的部分没有展开')
    return nodes(body, { props, slot: node.type === 'containerDirective' ? slot : undefined, path: [...ctx.path, target.id], placeholders: false, markers: false })
  }

  const root = structuredClone(tree)
  root.children = await nodes(root.children ?? [], {
    props: opts.props ?? {}, slot: opts.slot, path: [opts.root], placeholders: !!opts.placeholders, markers: !!opts.markers,
  })
  return root
}

/** Whether a body uses any composition syntax; most bodies skip expansion entirely. */
export function composes(md: string) {
  // remark reads a directive right after a word too ("A:prop[x]"), so no boundary before the colon.
  return /:(include|prop|slot)\b/.test(md)
}
