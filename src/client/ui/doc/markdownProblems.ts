// What is written like one of our blocks but is not read as one: a bracket missing, a `:::` missing or left over.
// Asks the parser that renders the page, so what is said here is what readers would see. Everything else is ordinary
// text and never wrong (spec: 2026-12-31-markdown-problems).
import { linter } from '@codemirror/lint'
import type { Extension } from '@codemirror/state'
import { parseMd, type Node } from '@/shared/markdown'
import { parseDeck } from '@/shared/slides'

/** Says what readers will see, then how to get what was probably meant. Symbols are in backticks. */
export interface Problem { from: number, to: number, message: string }

const BLOCKS = new Set(['callout', 'toggle', 'gallery', 'columns', 'column', 'tabs', 'tab', 'table', 'div', 'click', 'clicks', 'include', 'slot', 'component',
  'view', 'bookmark', 'video', 'audio', 'embed', 'clear', 'toc', 'notion'])
export const INLINE = new Set(['span', 'page', 'include', 'param', 'prop', 'emoji'])
/** Blocks that are only ever written right inside a certain other one. */
const PARENT: Record<string, string> = { tab: 'tabs', column: 'columns' }

const FENCE_RE = /^[\s>]*(:{3,})\s*$/
const OPENING_RE = /^((?:\s|>|[-*+]\s|\d+[.)]\s)*)(:{2,})([a-zA-Z][\w-]*)(.*)$/

interface Place { start: { line: number, offset: number }, end: { line: number, offset: number } }
const placeOf = (n: Node) => n.position as Place

/** What keeps `rest`, what follows a block's name, from being its [title] and {attributes}. */
function missing(rest: string): string {
  let quote = '', square = 0, curly = 0
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (c === '\\') { i++; continue }
    if (curly && (c === '"' || c === "'")) { if (!quote) quote = c; else if (quote === c) quote = '' }
    if (quote) continue
    if (curly) { if (c === '}') curly-- } else if (c === '[') square++
    else if (c === ']') square--
    else if (c === '{') curly++
    else if (c === '}') return '请补充开头的 `{`'
    if (square < 0) return '请补充开头的 `[`'
  }
  return quote ? `请补充末尾的引号 \`${quote}\`` : curly ? '请补充末尾的 `}`' : square ? '请补充末尾的 `]`' : '请将后面的内容移到下一行'
}

export function markdownProblems(md: string): Problem[] {
  const lines = md.split('\n'), starts: number[] = []
  for (let i = 0, at = 0; i < lines.length; at += lines[i++].length + 1) starts.push(at)
  const text = (line: number) => lines[line - 1] ?? ''
  const out: Problem[] = []
  const add = (line: number, message: string) => {
    const t = text(line), lead = /^[\s>]*/.exec(t)![0].length
    out.push({ from: starts[line - 1] + lead, to: starts[line - 1] + t.trimEnd().length, message })
  }
  /** Lines of only colons that nothing opened, and the openings whose end they were meant to be. */
  const spare: number[] = [], failed: number[] = []

  const container = (n: Node, colons: number) => {
    const { start, end } = placeOf(n), name = n.name as string
    // The first block inside that has as many colons: the next `:::` ends this block, whichever of the two it was meant for.
    const inside = (n.children ?? []).find(c => c.type === 'containerDirective' && (OPENING_RE.exec(text(placeOf(c).start.line))?.[2].length ?? 0) >= colons)
    const fence = FENCE_RE.exec(text(end.line))
    if (inside) {
      const line = placeOf(inside).start.line, inner = inside.name as string
      failed.push(start.line)
      const more = ':'.repeat(OPENING_RE.exec(text(line))![2].length + 1)
      if (PARENT[inner] === name) add(start.line, `${name} 将在第一个 \`${':'.repeat(colons)}\` 处提前结束。请将开头改为 \`${more}${name}\`，末尾改为 \`${more}\``)
      else add(start.line, `${name} 没有结束，第 ${line} 行的 ${inner} 将显示在其中。请在第 ${line} 行之前补充一行 \`${':'.repeat(colons)}\``
        + (PARENT[name] && PARENT[inner] ? '' : `；如果需要嵌套，请将开头改为 \`${more}${name}\`，末尾改为 \`${more}\``))
    } else if (!fence || end.line === start.line || fence[1].length < colons) {
      add(start.line, `${name} 没有结束，后面的内容都将显示在其中。请在结束处补充一行 \`${':'.repeat(colons)}\``)
    }
  }

  const visit = (n: Node) => {
    if (n.type === 'containerDirective' || n.type === 'leafDirective') {
      const { line } = placeOf(n).start, name = n.name as string
      if (!BLOCKS.has(name)) add(line, `没有名为 ${name} 的语法。请检查拼写`)
      if (n.type === 'containerDirective') container(n, OPENING_RE.exec(text(line))?.[2].length ?? 3)
    } else if (n.type === 'code') {
      const { start, end } = placeOf(n), mark = /(`{3,}|~{3,})/.exec(text(start.line))
      if (mark && !new RegExp(`^[\\s>]*\\${mark[1][0]}{${mark[1].length},}\\s*$`).test(end.line === start.line ? '' : text(end.line))) {
        add(start.line, `代码块没有结束，后面的内容都将显示为代码。请在结束处补充一行 ${mark[1]}`)
      }
    } else if (n.type === 'paragraph') {
      const { start, end } = placeOf(n)
      for (let l = start.line; l <= end.line; l++) {
        if (FENCE_RE.test(text(l))) { spare.push(l); continue }
        const opening = OPENING_RE.exec(text(l))
        // A label is a paragraph too, on the line of the block that has it.
        if (!opening || !BLOCKS.has(opening[3]) || placeOf(n).start.offset > starts[l - 1] + opening[1].length) continue
        if (opening[2].length > 2) failed.push(l)
        add(l, `${opening[3]} 语法未能生效，将显示为纯文本。${missing(opening[4])}`)
      }
    }
    n.children?.forEach((c, i) => {
      if (c.type === 'textDirective' && INLINE.has(c.name as string)) {
        const at = placeOf(c), last = md[at.end.offset - 1], next = md[at.end.offset]
        const lost = n.children![i + 1]?.type === 'text' && last !== '}' && (next === '{' ? '}' : next === '[' && last !== ']' ? ']' : '')
        if (lost) out.push({ from: at.start.offset, to: at.end.offset + 1, message: `从 \`${next}\` 开始将显示为纯文本。请补充末尾的 \`${lost}\`` })
      }
      visit(c)
    })
  }
  visit(parseMd(md))

  // One mistake, one mark: the end of an opening already marked is not marked as well.
  const waiting = [...failed]
  for (const l of spare) {
    const i = waiting.findIndex(f => f < l)
    if (i >= 0) waiting.splice(i, 1)
    else add(l, '前面没有需要结束的内容，这一行将显示为纯文本。如果是多余的，请删除')
  }
  return out.sort((a, b) => a.from - b.from)
}

/** The same for slides, one at a time: a block ends with its slide, and the settings above a slide are not Markdown. */
export function slidesProblems(source: string): Problem[] {
  const lines = source.split('\n'), starts: number[] = []
  for (let i = 0, at = 0; i < lines.length; at += lines[i++].length + 1) starts.push(at)
  return parseDeck(source).slides.flatMap(s => {
    const at = starts[s.contentStart] ?? 0
    return markdownProblems(lines.slice(s.contentStart, s.end).join('\n')).map(p => ({ ...p, from: p.from + at, to: p.to + at }))
  })
}

function said(message: string) {
  const dom = document.createElement('span')
  message.split(/`([^`]+)`/).forEach((part, i) => dom.appendChild(i % 2 ? Object.assign(document.createElement('code'), { textContent: part }) : document.createTextNode(part)))
  return dom
}

export const problemMarks = (slides: boolean): Extension => linter(
  view => (slides ? slidesProblems : markdownProblems)(view.state.doc.toString()).map(p => ({ ...p, severity: 'warning', renderMessage: () => said(p.message) })), { delay: 600 })
