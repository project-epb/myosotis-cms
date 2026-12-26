import { fromHtml } from 'hast-util-from-html'
import type { Canvas } from './canvas'
import { fileIdOf } from './file-ref'
import { slotChildren } from './include'
import { directiveAttrsText, parseMd, type Node } from './markdown'
import { UNKNOWN_PAGE, splitMentions } from './mentions'

// A body as plain words (spec: 2026-12-26-page-text), for search, outlines, cards and previews. Everything that needs
// words from Markdown takes them from here: cleaning the source with patterns always misses some syntax.

// ---- mentions ----
// A mention without a label is stored as its page's id between two characters Unicode reserves for a program's own
// use, never as a title: a text's readers may not all read the page it names, and titles change.

const OPEN = '\uFDD0', CLOSE = '\uFDD1'
/** For SQL that has to leave the marks out: how one starts, and its characters with the page id (a ULID) in it. */
export const MARK_OPEN = OPEN, MARK_LENGTH_STORED = 28
const MARK_RE = /\uFDD0([^\uFDD1]*)\uFDD1/g
/** Written text, without the characters that would read as a mark. */
const own = (s: string) => s.replace(/[\uFDD0\uFDD1]/g, '')
const mark = (id: string) => OPEN + own(id) + CLOSE

/** Ids of the pages a text names by its marks. */
export const markedIds = (text: string) => [...text.matchAll(MARK_RE)].map(m => m[1])
/** A text with its marks as titles; `titles` holds only pages the reader may see. */
export const fillMarks = (text: string, titles: Map<string, string>) =>
  text.replace(MARK_RE, (_, id: string) => { const title = titles.get(id); return title === undefined ? UNKNOWN_PAGE : title || '未命名' })
export const dropMarks = (text: string) => text.replace(MARK_RE, '')

// ---- extraction ----

export interface TextBlock {
  text: string
  /**
   * What an excerpt passes over: `title` a heading, or the name of a toggle, tab or group; `code`; `images` nothing but
   * images; `aside` a footnote, or the words on a canvas's line.
   */
  kind: 'text' | 'title' | 'code' | 'images' | 'aside'
}

/** Directives that show something other than words written here. */
const WORDLESS = new Set(['view', 'embed', 'toc', 'video', 'audio', 'notion', 'clear'])
/** Elements whose content is not part of the sentence, or not shown. */
const UNREAD = new Set(['rt', 'rp', 'script', 'style'])
/** Elements that start a line of their own. */
const LINES = /^(address|article|aside|blockquote|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|summary|table|tr|ul)$/
// Markdown leaves a tag and what follows it in separate nodes, so tags are read one at a time, not as a document.
const HTML_RE = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>|<(\/?)([a-z][^\s/<>]*)(?:"[^"]*"|'[^']*'|[^<>"'])*>|([^<]+|<)/gi

const decoded = (s: string) => s.includes('&') ? fromHtml(s, { fragment: true }).children.map(c => 'value' in c ? c.value : '').join('') : s
const attrsOf = (node: Node) => (node.attributes ?? {}) as Record<string, string | null | undefined>
const isLabel = (node: Node | undefined) => !!(node?.data as Record<string, unknown> | undefined)?.directiveLabel

/** A run of inline content as text. */
function phrase(nodes: Node[]): { text: string, words: boolean, images: boolean } {
  let out = '', words = false, images = false
  /** The unread element the walk is in: its tags are siblings of what they enclose. */
  let unread = ''
  const put = (s: string) => { if (!unread) { out += s; if (s.trim()) words = true } }
  const say = (s: string) => put(own(s).replace(/\s+/g, ' '))
  const visitAll = (list: Node[] | undefined) => (list ?? []).forEach(visit)
  /** Whether visiting the children wrote anything to read. */
  const labelled = (node: Node) => { const at = out.length; visitAll(node.children); return !!out.slice(at).trim() }

  function html(source: string) {
    for (const [, close, tag, text] of source.matchAll(HTML_RE)) {
      if (text !== undefined) { say(decoded(text)); continue }
      const name = tag?.toLowerCase()
      if (!name) continue
      if (UNREAD.has(name)) unread = close ? '' : name
      // The end tags of rt and rp may be left out.
      else if (name === 'ruby' && close) unread = ''
      else if (LINES.test(name)) put('\n')
      else if (name === 'br' || name === 'td' || name === 'th') put(' ')
    }
  }

  function directive(node: Node) {
    const name = String(node.name), attrs = attrsOf(node)
    if (name === 'page') { if (!labelled(node)) put(mark(attrs.id ?? '')); return }
    if (name === 'span' || name === 'include' || name === 'component') return visitAll(node.children)
    if (name === 'notion') return
    if (name === 'emoji') { put(':'); visitAll(node.children); put(':'); return }
    if ((name === 'param' || name === 'prop') && node.children?.length) return say(attrs.default ?? '')
    // Ordinary text that only looks like a directive ("10:30"), as the renderer shows it.
    const label = !!node.children?.length
    say(`:${name}${label ? '[' : ''}`)
    visitAll(node.children)
    say((label ? ']' : '') + directiveAttrsText(attrs as Record<string, string>))
  }

  function visit(node: Node) {
    switch (node.type) {
      case 'text': case 'inlineCode': return say(String(node.value))
      case 'break': return put(' ')
      case 'html': return html(String(node.value))
      case 'image': case 'imageReference': {
        const alt = own(String(node.alt ?? '')).replace(/\s+/g, ' ').trim()
        if (!unread) { out += alt ? `[图片：${alt}]` : '[图片]'; images = true }
        return
      }
      case 'link': {
        if (labelled(node)) return
        const url = String(node.url)
        if (url.startsWith('page:')) put(mark(url.slice(5)))
        else if (fileIdOf(url) === null) say(url)
        return
      }
      case 'textDirective': return directive(node)
      default: return visitAll(node.children)
    }
  }

  visitAll(nodes)
  return { text: out.replace(/ *\n\s*/g, '\n').replace(/ {2,}/g, ' ').trim(), words, images }
}

/** A parsed body's blocks, in order, without those that hold no words. Includes are not expanded: only what is written here. */
export function textBlocks(tree: Node): TextBlock[] {
  const out: TextBlock[] = []
  const push = (runs: ReturnType<typeof phrase>[], kind: TextBlock['kind'], text = runs[0]?.text ?? '') => {
    if (text) out.push({ text, kind: kind === 'text' && !runs.some(r => r.words) ? 'images' : kind })
  }
  function flow(list: Node[], kind: 'text' | 'aside') {
    for (const node of list) {
      const children = node.children ?? []
      switch (node.type) {
        case 'paragraph': push([phrase(children)], kind); break
        case 'heading': push([phrase(children)], 'title'); break
        case 'html': push([phrase([node])], kind); break
        case 'code': { const text = own(String(node.value)); if (text.trim()) out.push({ text, kind: 'code' }); break }
        case 'table': {
          const rows = children.map(row => (row.children ?? []).map(cell => phrase(cell.children ?? [])))
          push(rows.flat(), kind, rows.map(cells => cells.map(c => c.text).filter(Boolean).join(' ')).filter(Boolean).join('\n'))
          break
        }
        case 'footnoteDefinition': flow(children, 'aside'); break
        case 'leafDirective':
          if (node.name === 'bookmark') { const { title, url } = attrsOf(node); push([phrase([{ type: 'text', value: title || url || '' }])], kind) }
          else if (!WORDLESS.has(String(node.name)) && node.name !== 'include') push([phrase(children)], kind)
          break
        case 'containerDirective': {
          const [first, ...rest] = children
          if (node.name === 'include' || node.name === 'slot') flow(slotChildren(node), kind)
          else if ((node.name === 'toggle' || node.name === 'tab') && isLabel(first)) { push([phrase(first.children ?? [])], 'title'); flow(rest, kind) }
          else {
            // A gallery's caption shows above it; its other attributes are not words.
            if (node.name === 'gallery') push([phrase([{ type: 'text', value: attrsOf(node).caption ?? '' }])], 'title')
            flow(children, kind)
          }
          break
        }
        default: flow(children, kind)
      }
    }
  }
  flow(tree.children ?? [], 'text')
  return out
}

/** The words on a canvas: its notes, each written like a body, group names and the words on lines. */
export const canvasBlocks = (c: Canvas): TextBlock[] => [
  ...c.nodes.flatMap(n => n.type === 'text' ? textBlocks(parseMd(n.text)) : n.type === 'group' ? plainBlocks(n.label ?? '', 'title') : []),
  ...c.edges.flatMap(e => plainBlocks(e.label ?? '', 'aside')),
]

/** A value that is not Markdown (a description, a label) as a block. */
export const plainBlocks = (value: string, kind: TextBlock['kind'] = 'text'): TextBlock[] =>
  value.trim() ? [{ text: own(value).trim(), kind }] : []

/** A text property's value: mentions are all the syntax it has. */
export const propertyText = (value: string) =>
  splitMentions(value).map(s => 'text' in s ? own(s.text) : s.label.trim() ? own(s.label) : mark(s.id)).join('')

export const blocksText = (blocks: TextBlock[]) => blocks.map(b => b.text).join('\n')

// ---- excerpt ----

/** Characters an excerpt goes on to the next paragraph below, and is cut at. */
const ENOUGH = 40, MOST = 200
/** What a mark counts for: how long its title is depends on the reader, and may change. */
const MARK_LENGTH = 4
/** A text's characters, a mark being one; code points, so that an emoji is not cut in two. */
const units = (text: string) => text.match(/\uFDD0[^\uFDD1]*\uFDD1|[\s\S]/gu) ?? []
const lengthOf = (unit: string) => unit.startsWith(OPEN) ? MARK_LENGTH : 1

/** The opening of a page: its first paragraph, with the next ones while that is short. Marks stay whole. */
export function excerptOf(blocks: TextBlock[]): string {
  const kept: string[] = []
  let length = 0
  for (const b of blocks) {
    if (b.kind !== 'text') continue
    if (length >= ENOUGH) break
    if (kept.length) { kept.push(' '); length++ }
    for (const unit of units(b.text.replace(/\s+/g, ' '))) {
      length += lengthOf(unit)
      if (length > MOST) return kept.join('').trimEnd() + '…'
      kept.push(unit)
    }
  }
  return kept.join('')
}
