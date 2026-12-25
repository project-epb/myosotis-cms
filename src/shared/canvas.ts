import { mentionedIds } from './refs'

// A canvas page's body: one JSON object per line, each a node or an edge of JSON Canvas 1.0
// (https://jsoncanvas.org/spec/1.0/). Lines keep collaborators apart: every change replaces, adds or removes
// whole lines, so concurrent edits of different items never touch each other's text, and two edits of the
// same item leave two whole lines, of which the last counts. Never rewrite the whole body on an edit.
// The standard `.canvas` file (one JSON document) exists only at the borders: import, export and the CMS API.

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left'
export type CanvasEnd = 'none' | 'arrow'
/** The spec's presets, "1" red to "6" purple, or a hex color. */
export type CanvasColor = string

interface NodeBase { id: string, x: number, y: number, width: number, height: number, color?: CanvasColor }
export interface TextNode extends NodeBase { type: 'text', text: string }
/** `file` is `page:<id>`, `view:<view id>` or `file:<id>` (an uploaded image); anything else came from an import. */
export interface FileNode extends NodeBase { type: 'file', file: string, subpath?: string }
export interface LinkNode extends NodeBase { type: 'link', url: string }
export interface GroupNode extends NodeBase { type: 'group', label?: string }
export type CanvasNode = TextNode | FileNode | LinkNode | GroupNode
export interface CanvasEdge {
  id: string, fromNode: string, toNode: string, fromSide?: CanvasSide, toSide?: CanvasSide
  /** Defaults to none. */
  fromEnd?: CanvasEnd
  /** Defaults to arrow. */
  toEnd?: CanvasEnd
  color?: CanvasColor, label?: string
}
export type CanvasItem = CanvasNode | CanvasEdge

export interface Canvas {
  /** In z-order, lowest first. */
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  /** Lines that hold no valid item. They stay in the body; only showing them is skipped. */
  problems: { line: number, reason: string }[]
}

const isEdge = (o: object): o is CanvasEdge => 'fromNode' in o
const NODE_FIELD = { text: 'text', file: 'file', link: 'url', group: null } as const
const SIDES = ['top', 'right', 'bottom', 'left'], ENDS = ['none', 'arrow']

/** Why `o` is not a node or edge, or null when it is one. Unknown fields are allowed and kept. */
function itemProblem(o: unknown): string | null {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return '不是一个对象'
  const v = o as Record<string, unknown>
  if (typeof v.id !== 'string' || !v.id) return '缺少 id'
  for (const k of ['color', 'label']) if (v[k] !== undefined && typeof v[k] !== 'string') return `${k} 须是文字`
  if ('fromNode' in v || 'toNode' in v) {
    if (typeof v.fromNode !== 'string' || typeof v.toNode !== 'string') return '连线缺少 fromNode 或 toNode'
    for (const k of ['fromSide', 'toSide']) if (v[k] !== undefined && !SIDES.includes(v[k] as string)) return `${k} 须是 top、right、bottom 或 left`
    for (const k of ['fromEnd', 'toEnd']) if (v[k] !== undefined && !ENDS.includes(v[k] as string)) return `${k} 须是 none 或 arrow`
    return null
  }
  if (typeof v.type !== 'string' || !Object.hasOwn(NODE_FIELD, v.type)) return 'type 须是 text、file、link 或 group'
  for (const k of ['x', 'y', 'width', 'height']) if (typeof v[k] !== 'number' || !Number.isFinite(v[k])) return `${k} 须是数字`
  for (const k of ['width', 'height']) if ((v[k] as number) <= 0) return `${k} 须大于 0`
  const field = NODE_FIELD[v.type as keyof typeof NODE_FIELD]
  return field && typeof v[field] !== 'string' ? `缺少 ${field}` : null
}

interface Line { start: number, /** Past the line break, if any. */ end: number, item: CanvasItem | null, problem: string | null }

function readLines(body: string): Line[] {
  const out: Line[] = []
  for (let start = 0; start < body.length;) {
    const nl = body.indexOf('\n', start)
    const end = nl < 0 ? body.length : nl + 1
    const text = body.slice(start, end).trim()
    let item: CanvasItem | null = null, problem: string | null = null
    if (text) {
      try {
        const o: unknown = JSON.parse(text)
        problem = itemProblem(o)
        if (!problem) item = o as CanvasItem
      } catch { problem = '不是合法的 JSON' }
    }
    out.push({ start, end, item, problem })
    start = end
  }
  // A line named like a card is not a newer version of it. Taken for one, either would hide the other, and the next edit delete it.
  const cards = new Set(out.flatMap(l => l.item && !isEdge(l.item) ? [l.item.id] : []))
  for (const l of out) if (l.item && isEdge(l.item) && cards.has(l.item.id)) { l.item = null; l.problem = 'id 和一张卡片重复' }
  return out
}

export function parseCanvas(body: string): Canvas {
  const lines = readLines(body)
  // The last line of an id counts, at its own place in the order.
  const last = new Map<string, number>()
  lines.forEach((l, i) => { if (l.item) last.set(l.item.id, i) })
  const items = lines.flatMap((l, i) => l.item && last.get(l.item.id) === i ? [l.item] : [])
  return {
    nodes: items.filter((i): i is CanvasNode => !isEdge(i)),
    edges: items.filter(isEdge),
    problems: lines.flatMap((l, i) => l.problem ? [{ line: i + 1, reason: l.problem }] : []),
  }
}

export interface TextEdit { at: number, remove: number, insert: string }

/**
 * The text edits that put items (added at the end, or replacing the line of the same id) and remove ids.
 * Ordered from the end of the body backwards, so they can be applied one after another as they are.
 */
export function canvasEdits(body: string, change: { put?: CanvasItem[], remove?: string[] }): TextEdit[] {
  const lines = readLines(body)
  const last = new Map<string, number>()
  lines.forEach((l, i) => { if (l.item) last.set(l.item.id, i) })
  const put = new Map((change.put ?? []).map(i => [i.id, i]))
  const remove = new Set(change.remove ?? [])
  const edits: TextEdit[] = []
  const added = [...put.values()].filter(i => !last.has(i.id) && !remove.has(i.id))
  if (added.length) {
    const open = body.length > 0 && !body.endsWith('\n')
    edits.push({ at: body.length, remove: 0, insert: (open ? '\n' : '') + added.map(i => JSON.stringify(i) + '\n').join('') })
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const { start, end, item } = lines[i]
    if (!item) continue
    const next = put.get(item.id)
    const gone = remove.has(item.id) || (next && last.get(item.id) !== i)
    if (gone) edits.push({ at: start, remove: end - start, insert: '' })
    // The line break goes along: two people replacing one line then leave two lines, not one unreadable one.
    else if (next && JSON.stringify(next) !== JSON.stringify(item)) edits.push({ at: start, remove: end - start, insert: JSON.stringify(next) + '\n' })
  }
  return edits
}

export const applyCanvasEdits = (body: string, edits: TextEdit[]) =>
  edits.reduce((s, e) => s.slice(0, e.at) + e.insert + s.slice(e.at + e.remove), body)

/** The standard `.canvas` document. */
export const toCanvasFile = (c: Pick<Canvas, 'nodes' | 'edges'>) => JSON.stringify({ nodes: c.nodes, edges: c.edges }, null, '\t')

/**
 * A whole body from outside (an import, an agent's write), as lines: accepts a `.canvas` document as well.
 * Unlike an open page's body, one that has a bad item, or an id twice, is refused.
 */
export function canvasBody(input: string): { body: string } | { error: string } {
  if (!input.trim()) return { body: '' }
  let doc: { nodes?: unknown, edges?: unknown } | null = null
  try {
    const o: unknown = JSON.parse(input)
    if (o && typeof o === 'object' && !Array.isArray(o) && !('id' in o)) doc = o
  } catch { /* lines */ }
  const seen = new Set<string>()
  if (!doc) {
    for (const [i, { item, problem }] of readLines(input).entries()) {
      if (problem) return { error: `第 ${i + 1} 行：${problem}` }
      if (item && seen.has(item.id)) return { error: `第 ${i + 1} 行：id「${item.id}」前面已经用过` }
      if (item) seen.add(item.id)
    }
    return { body: input.endsWith('\n') ? input : input + '\n' }
  }
  const items: CanvasItem[] = []
  for (const key of ['nodes', 'edges'] as const) {
    const list = doc[key] ?? []
    if (!Array.isArray(list)) return { error: `${key} 须是数组` }
    for (const [i, o] of list.entries()) {
      const problem = itemProblem(o)
      if (problem) return { error: `${key} 第 ${i + 1} 项：${problem}` }
      const item = o as CanvasItem
      let { id } = item
      if (seen.has(id) && !isEdge(item)) return { error: `${key} 第 ${i + 1} 项：id「${id}」前面已经用过` }
      // Some programs number cards and lines apart. Nothing refers to a line by its id, so it can take another.
      while (seen.has(id)) id += '_'
      seen.add(id)
      items.push({ ...item, id })
    }
  }
  return { body: items.map(i => JSON.stringify(i) + '\n').join('') }
}

/** `color` as CSS: a preset (canvas.css has their light and dark shades) or the hex color; nothing for anything else. */
export const canvasColor = (color: string | undefined): string | undefined =>
  !color ? undefined : /^[1-6]$/.test(color) ? `var(--canvas-${color})` : /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : undefined

/** What a `file` node points at in this instance, or null for a path from another program. */
export function canvasTarget(file: string): { kind: 'page' | 'view' | 'file', id: string } | null {
  const m = /^(page|view|file):([0-9A-Za-z_-]+)$/.exec(file)
  return m ? { kind: m[1] as 'page' | 'view' | 'file', id: m[2] } : null
}

/** Pages, views and files a canvas refers to, from its cards and inside its notes. */
export function canvasRefs(c: Canvas): { pages: string[], views: string[], files: string[] } {
  const out = { page: new Set<string>(), view: new Set<string>(), file: new Set<string>() }
  for (const n of c.nodes) {
    if (n.type === 'file') { const t = canvasTarget(n.file); if (t) out[t.kind].add(t.id) }
    if (n.type === 'text') {
      for (const id of mentionedIds(n.text)) out.page.add(id)
      // Images and attachments, and the files a directive names (::video{src="file:…"}).
      for (const m of n.text.matchAll(/(?:\]\(|=["']?)file:([0-9A-Z]+)/g)) out.file.add(m[1])
    }
  }
  return { pages: [...out.page], views: [...out.view], files: [...out.file] }
}

/** The words on a canvas, for search: notes, group names and edge labels. */
export const canvasText = (c: Canvas) =>
  [...c.nodes.map(n => n.type === 'text' ? n.text : n.type === 'group' ? n.label ?? '' : ''), ...c.edges.map(e => e.label ?? '')].filter(Boolean).join('\n')

/** What a canvas's own settings say. They belong to the canvas, not to the reader. */
export interface CanvasLook {
  /** Absent: the reader's own. */
  theme?: 'light' | 'dark'
  pattern: 'dots' | 'lines' | 'none'
  /** Cards moved or resized by hand stop on the grid. */
  snap: boolean
}

/** The grid that shows on a canvas, and that cards stop on. */
export const CANVAS_GRID = 20

/** From the words in `sys.canvas`. What is absent or unknown is the default. */
export function canvasLook(words: unknown): CanvasLook {
  const has = (w: string) => Array.isArray(words) && words.includes(w)
  return { theme: has('dark') ? 'dark' : has('light') ? 'light' : undefined, pattern: has('lines') ? 'lines' : has('plain') ? 'none' : 'dots', snap: !has('no-snap') }
}

/** The words for a look; undefined when all of it is the default. */
export function lookWords({ theme, pattern, snap }: CanvasLook): string[] | undefined {
  const words = [...theme ? [theme] : [], ...pattern === 'lines' ? ['lines'] : pattern === 'none' ? ['plain'] : [], ...snap ? [] : ['no-snap']]
  return words.length ? words : undefined
}
