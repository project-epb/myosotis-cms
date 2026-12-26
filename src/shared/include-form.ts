// The three ways to write an include, as text: `:include` inline, `::include` on its own and `:::include` … `:::` around
// content. Finds where a container ends and rewrites an include from one form to another, for the editor.
// Structure always comes from the renderer's parser: lists, quotes and code decide what a line of colons means.
import { formatInclude, slotChildren, type IncludeParts, type Node } from './include'
import { parseMd } from './markdown'

export type IncludeForm = 'inline' | 'block' | 'container'
export const formOf = (colons: string): IncludeForm => colons.length === 1 ? 'inline' : colons.length === 2 ? 'block' : 'container'
const TYPES: Record<IncludeForm, string> = { inline: 'textDirective', block: 'leafDirective', container: 'containerDirective' }

export interface Range { from: number, to: number }

const rangeOf = (n: Node): Range => {
  const p = n.position as { start: { offset: number }, end: { offset: number } }
  return { from: p.start.offset, to: p.end.offset }
}
const lineStart = (doc: string, at: number) => doc.lastIndexOf('\n', at - 1) + 1
const idOf = (n: Node) => (n.attributes as Record<string, string> | undefined)?.id

/** The opening colons of a container, and its closing ones: null when nothing closes it. */
function fences(doc: string, node: Node): { open: Range, close: Range | null } {
  const { from, to } = rangeOf(node)
  const size = /^:+/.exec(doc.slice(from, to))![0].length
  const end = /\n[\s>]*(:{3,})\s*$/.exec(doc.slice(from, to))
  const last = node.children?.at(-1), line = end && from + end.index + end[0].indexOf(':')
  // Colons that belong to what is inside (the end of another container, a line of code) do not close this one.
  const at = line !== null && (!last || rangeOf(last).to <= line) ? line : null
  return { open: { from, to: from + size }, close: at === null ? null : { from: at, to: at + end![1].length } }
}

export interface Container { name: 'include' | 'gallery', /** The page an include names. */ id: string, attributes: Record<string, string>, open: Range, close: Range }

/** The includes around content, and the galleries: where each opens and closes, and how far one that nothing closes goes. */
export function openContainers(doc: string): (Omit<Container, 'close'> & { close: Range | null, to: number })[] {
  if (!/:::(?:include|gallery)/.test(doc)) return []
  const out: ReturnType<typeof openContainers> = []
  const visit = (n: Node) => {
    const id = n.name === 'include' ? idOf(n) : n.name === 'gallery' ? '' : undefined
    if (n.type === 'containerDirective' && (id || id === '')) {
      out.push({ name: n.name as Container['name'], id: id!, attributes: (n.attributes ?? {}) as Record<string, string>, ...fences(doc, n), to: rangeOf(n).to })
    }
    n.children?.forEach(visit)
  }
  visit(parseMd(doc))
  return out
}
/** Those that are closed. */
export const editorContainers = (doc: string): Container[] => openContainers(doc).flatMap(({ to: _, close, ...c }) => close ? { ...c, close } : [])
export const includeContainers = (doc: string) => editorContainers(doc).filter(c => c.name === 'include').map(({ id, open, close }) => ({ id, open, close }))

/** The include (or gallery) written at `from`, and the nodes around it, the root first. */
function find(tree: Node, from: number): { node: Node, path: Node[] } | null {
  const path: Node[] = []
  const visit = (n: Node): Node | null => {
    if ((n.name === 'include' || n.name === 'gallery') && n.type.endsWith('Directive') && rangeOf(n).from === from) return n
    path.push(n)
    for (const c of n.children ?? []) { const hit = visit(c); if (hit) return hit }
    path.pop()
    return null
  }
  const node = visit(tree)
  return node && { node, path }
}

/** Content passed to a container, as a range; null for none. */
function contentRange(node: Node): Range | null {
  const kids = slotChildren(node)
  return kids.length ? { from: rangeOf(kids[0]).from, to: rangeOf(kids.at(-1)!).to } : null
}

export interface IncludePlace {
  form: IncludeForm
  /** What it passes, as written: the label of an inline one, the content of a container. */
  content: string
  /** The forms it can take where it is, its own among them. */
  forms: IncludeForm[]
}

/** The place of the include whose head is written at `head`. */
export function includePlace(doc: string, head: Range, parts: IncludeParts): IncludePlace {
  const form = formOf(parts.colons)
  const node = form === 'container' ? find(parseMd(doc), head.from)?.node : null
  const at = node && contentRange(node)
  return {
    form, content: at ? doc.slice(at.from, at.to) : parts.label ?? '',
    forms: (['inline', 'block', 'container'] as const).filter(f => f === form || rewriteInclude(doc, head, parts, parts, f)),
  }
}

export interface Rewrite { changes: (Range & { insert: string })[], /** Where the cursor goes, in the new text. */ cursor: number }

export function applyChanges(doc: string, changes: Rewrite['changes']): string {
  let out = '', at = 0
  for (const c of changes) { out += doc.slice(at, c.from) + c.insert; at = c.to }
  return out + doc.slice(at)
}

/**
 * Rewrites the include whose head is at `head` as `next` in the given form; null removes it, leaving the content of a
 * container. Answers null for a form that cannot pass the content it has, or that would change what is around it.
 */
export function rewriteInclude(doc: string, head: Range, cur: IncludeParts, next: IncludeParts | null, form: IncludeForm = formOf(cur.colons)): Rewrite | null {
  const now = formOf(cur.colons)
  /** `lead` is what comes before the include in `main`, `cursor` where the cursor goes in it. */
  const done = (main: Range & { insert: string }, others: Rewrite['changes'] = [], cursor = main.insert.length, lead = 0): Rewrite | null => {
    const changes = [main, ...others].sort((a, b) => a.from - b.from)
    const start = main.from + others.reduce((n, c) => c.from < main.from ? n + c.insert.length - (c.to - c.from) : n, 0)
    if (next && form !== now && !keepsRest(doc, head.from, applyChanges(doc, changes), start + lead, form)) return null
    return { changes, cursor: start + cursor }
  }
  if (next && form === now) return done({ ...head, insert: formatInclude({ ...next, colons: cur.colons }) })
  const found = find(parseMd(doc), head.from)
  if (!found) return next ? null : done({ ...head, insert: '' })

  const { node, path } = found, parent = path.at(-1)!
  const write = (colons: string, label: string | null = null) => formatInclude({ ...next!, colons, label })
  // What further lines of this block start with: quote marks, and spaces for list markers.
  const first = rangeOf(now === 'inline' ? parent : node).from
  const pad = doc.slice(lineStart(doc, first), first).replace(/[^>\s]/g, ' ')
  const blank = `\n${pad.trimEnd()}`, gap = `${blank}\n${pad}`
  // Blocks that only the include kept apart need a blank line instead.
  const i = parent.children!.indexOf(node), prev = parent.children![i - 1], after = parent.children![i + 1]
  const joined = (from: number, to: number) => doc.slice(from, to).split('\n').length < 3
  const before = now !== 'inline' && prev && joined(rangeOf(prev).to, rangeOf(node).from) ? `\n${pad}` : ''
  const below = now !== 'inline' && after && joined(rangeOf(node).to, rangeOf(after).from) ? blank : ''

  if (now === 'container') {
    const { close } = fences(doc, node), content = contentRange(node)
    if (next && (content || !close)) return null
    if (!content) {
      const text = !next ? '' : form === 'block' ? write('::') : before + write(':')
      return done({ from: head.from, to: close?.to ?? head.to, insert: form === 'inline' ? text + below : text }, [], text.length, form === 'inline' ? before.length : 0)
    }
    // The content stays where it is, so that others may go on editing it.
    return done({ from: head.from, to: content.from, insert: before }, close ? [{ from: content.to, to: close.to, insert: below }] : [])
  }
  if (!next) return done({ ...head, insert: '' })
  if (form === 'inline') {
    const text = before + write(':', next.label)
    return done({ ...head, insert: text + below }, [], text.length, before.length)
  }

  const text = (cur.label ?? '').trim()
  if (text && form === 'block') return null
  const opening = form === 'container' ? `${write(':::')}\n${pad}${text}` : write('::')
  const all = form === 'container' ? `${opening}\n${pad}:::` : opening
  const wider = form === 'container' ? widen(doc, path, 3) : []
  if (now === 'block') return done({ ...head, insert: all }, wider, opening.length)
  // A paragraph around it is parted.
  if (parent.type !== 'paragraph') return null
  const around = rangeOf(parent), left = doc.slice(around.from, head.from), right = doc.slice(head.to, around.to)
  const lead = left.trim() ? gap : '', trail = right.trim() ? gap : ''
  return done({
    from: head.from - (/\n[\s>]*$|[^\S\n]*$/.exec(left)?.[0].length ?? 0), to: head.to + /^\n[\s>]*|^[^\S\n]*/.exec(right)![0].length, insert: lead + all + trail,
  }, wider, lead.length + opening.length, lead.length)
}

/**
 * What keeps a line of `size` colons about to be written at `at` from ending the include it is in: more colons for that one
 * and those around it. Nothing when it has no end yet, or its end is really that of something inside it: then the
 * writer is closing it.
 */
export function roomFor(doc: string, at: number, size: number): Rewrite['changes'] {
  if (!doc.includes(':::include')) return []
  let hit: Node[] | null = null
  const visit = (n: Node, path: Node[]) => {
    const here = [...path, n]
    if (n.type === 'containerDirective' && n.name === 'include') {
      const { open, close } = fences(doc, n)
      if (close && lineStart(doc, at) > open.from && at < lineStart(doc, close.from)) hit = here
    }
    n.children?.forEach(c => visit(c, here))
  }
  visit(parseMd(doc), [])
  if (!hit) return []
  const ended = (n: Node): boolean => (n.type !== 'containerDirective' || !!fences(doc, n).close) && (n.children ?? []).every(ended)
  return ended((hit as Node[]).at(-1)!) ? widen(doc, hit, size) : []
}

/** More colons for the containers around `at`, for a line of `size` colons about to be written there. */
export function widenAround(doc: string, at: number, size: number): Rewrite['changes'] {
  const path: Node[] = []
  const visit = (n: Node) => {
    const { close } = n.type === 'containerDirective' ? fences(doc, n) : { close: null }
    if (close && lineStart(doc, at) > rangeOf(n).from && at <= lineStart(doc, close.from)) path.push(n)
    n.children?.forEach(visit)
  }
  if (doc.includes(':::')) visit(parseMd(doc))
  return widen(doc, path, size)
}

/** Gives the containers of `path` more colons, where a line of `size` inside would close them. */
function widen(doc: string, path: Node[], size: number): Rewrite['changes'] {
  const changes: Rewrite['changes'] = []
  for (const c of path.filter(n => n.type === 'containerDirective').reverse()) {
    const { open, close } = fences(doc, c), now = open.to - open.from
    size = Math.max(now, size + 1)
    if (size > now) for (const r of [open, close]) if (r && r.to - r.from < size) changes.push({ ...r, insert: ':'.repeat(size) })
  }
  return changes.sort((a, b) => a.from - b.from)
}

/** Whether the include went from `doc` to `out` in the wanted form, and everything else still means the same. */
function keepsRest(doc: string, from: number, out: string, to: number, form: IncludeForm) {
  const a = parseMd(doc), b = parseMd(out), was = find(a, from)?.node, is = find(b, to)?.node
  return !!was && is?.type === TYPES[form] && idOf(is) === idOf(was) && outline(a, was) === outline(b, is)
}

/** All that a body says, block by block, but for how its text is split into paragraphs and what holds the content of `include`. */
function outline(tree: Node, include: Node): string {
  const out: { path: string, text: string }[] = []
  let count = 0
  const visit = (n: Node, path: string) => {
    if (n.type === 'break') return
    if (n === include) out.push({ path, text: '\0include' })
    else if (n.type === 'text') {
      const last = out.at(-1), text = String(n.value).replace(/\s+/g, '')
      if (last?.path === `${path}/text`) last.text += text
      else if (text) out.push({ path: `${path}/text`, text })
    } else if (!n.children) out.push({ path: `${path}/${n.type}`, text: JSON.stringify({ ...n, position: undefined }) })
    const inner = n === include || n.type === 'paragraph' ? path : `${path}/${n.type}${++count}${JSON.stringify([n.name, n.attributes, n.url, n.depth])}`
    for (const c of n === include && n.type === 'containerDirective' ? slotChildren(n) : n.children ?? []) visit(c, inner)
  }
  visit(tree, '')
  return JSON.stringify(out)
}
