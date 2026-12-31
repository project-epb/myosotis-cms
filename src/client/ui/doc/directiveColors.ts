// Names the parts of a directive as those of an HTML tag, so that they are coloured as one (codeStyle.ts).
import { syntaxTree } from '@codemirror/language'
import { Prec, RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { tags, type Tag } from '@lezer/highlight'
import { codeStyle } from './codeStyle'
import { INLINE } from './markdownProblems'

const PARTS = { name: tags.tagName, /** All of `{…}`, around the rest. */ attrs: tags.punctuation, key: tags.attributeName, value: tags.attributeValue } satisfies Record<string, Tag>
export type Part = keyof typeof PARTS

const BLOCK_RE = /^((?:\s|>|[-*+]\s|\d+[.)]\s)*)(:{2,}[a-zA-Z][\w-]*)/
const INLINE_RE = new RegExp(`(?<![:\\w])(:(?:${[...INLINE].join('|')}))(?=[[{])`, 'g')
const LABEL_RE = /\[(?:\\.|[^\]\\])*\]/y, ATTRS_RE = /\{(?:"[^"]*"|'[^']*'|[^}"'])*\}?/y
/** `.class` and `#id` stand for a value whose name is left out. */
const ATTR_RE = /([.#][^\s"'=<>`{}.#]+)|([a-zA-Z_:][\w:.-]*)(?:\s*=\s*("[^"]*"?|'[^']*'?|[^\s"'=<>`{}]+))?/g

/** Where the parts of the directives of one line are, in order. */
export function directiveParts(line: string): { from: number, to: number, part: Part }[] {
  const out: { from: number, to: number, part: Part }[] = []
  const rest = (at: number) => {
    LABEL_RE.lastIndex = at
    if (LABEL_RE.test(line)) at = LABEL_RE.lastIndex
    ATTRS_RE.lastIndex = at
    const attrs = ATTRS_RE.exec(line)
    if (!attrs) return
    out.push({ from: at, to: ATTRS_RE.lastIndex, part: 'attrs' })
    for (const m of attrs[0].slice(1).matchAll(ATTR_RE)) {
      const value = m[1] ?? m[3], from = at + 1 + m.index, to = from + m[0].length
      if (m[2]) out.push({ from, to: from + m[2].length, part: 'key' })
      if (value) out.push({ from: to - value.length, to, part: 'value' })
    }
  }
  const block = BLOCK_RE.exec(line)
  if (block) {
    out.push({ from: block[1].length, to: block[0].length, part: 'name' })
    rest(block[0].length)
  } else for (const m of line.matchAll(INLINE_RE)) {
    out.push({ from: m.index, to: m.index + m[1].length, part: 'name' })
    rest(m.index + m[1].length)
  }
  return out
}

const FENCE_RE = /^[\s>]*:{3,}\s*$/
const marks = Object.fromEntries(Object.entries(PARTS).map(([part, tag]) => [part, Decoration.mark({ class: codeStyle.style([tag]) ?? '' })])) as Record<Part, Decoration>

/** A code block holds the tree of its own language. */
const inCode = (at: SyntaxNode) => { for (let n: SyntaxNode | null = at; n; n = n.parent) if (/Code/.test(n.name)) return true; return false }

function decorations(view: EditorView): DecorationSet {
  const set = new RangeSetBuilder<Decoration>(), { doc } = view.state, tree = syntaxTree(view.state)
  let done = -1
  for (const { from, to } of view.visibleRanges) for (let at = from; at <= to;) {
    const line = doc.lineAt(at)
    at = line.to + 1
    if (line.from <= done || !line.text.includes(':')) continue
    done = line.from
    const end = FENCE_RE.test(line.text)
    const parts = end ? [{ from: line.text.search(/:/), to: line.text.trimEnd().length, part: 'name' as const }] : directiveParts(line.text)
    for (const p of parts) if (!inCode(tree.resolveInner(line.from + p.from, 1))) set.add(line.from + p.from, line.from + p.to, marks[p.part])
  }
  return set.finish()
}

// Lowest: inside the marks of Markdown's own highlighting, which would win over it, as in an address.
export const directiveColors: Extension = [EditorView.styleModule.of(codeStyle.module!), Prec.lowest(ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = decorations(view) }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = decorations(u.view) }
}, { decorations: v => v.decorations }))]
