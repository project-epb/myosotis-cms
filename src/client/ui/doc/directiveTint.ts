// A faint ground under every `:::` block, from its opening line to its closing one, darker with each block inside.
// Reads lines rather than parsing: it runs on every keystroke, and a wrong guess only costs a colour.
import { RangeSetBuilder, type Extension, type Text } from '@codemirror/state'
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view'

const LEAD = String.raw`^\s*(?:(?:>|[-*+]|\d+[.)])\s+)*`
const OPEN_RE = new RegExp(`${LEAD}(:{3,})[a-zA-Z]`), CLOSE_RE = /^[\s>]*(:{3,})\s*$/
const CODE_RE = new RegExp(`${LEAD}(\`{3,}|~{3,})(.*)$`)
const DEEPEST = 4

interface BlockLine { depth: number, fence?: 'open' | 'close' }

/** For each line, how many blocks hold it, and whether it opens or closes one. A block that nothing closes does not count. */
export function blockLines(lines: Iterable<string>): BlockLine[] {
  const out: BlockLine[] = []
  const open: { at: number, size: number }[] = []
  let code: string | null = null
  for (const text of lines) {
    const n = out.push({ depth: 0 }) - 1
    const mark = CODE_RE.exec(text)
    if (code) { if (mark && mark[1].startsWith(code) && !mark[2].trim()) code = null; continue }
    if (mark) { code = mark[1]; continue }
    const opens = OPEN_RE.exec(text), closes = CLOSE_RE.exec(text)
    if (opens) open.push({ at: n, size: opens[1].length })
    if (!closes) continue
    // The outermost block these colons are enough for ends, as the parser has it, with all that is still open inside.
    const i = open.findIndex(o => o.size <= closes[1].length)
    if (i < 0) continue
    const { at } = open[i]
    open.length = i
    for (let k = at; k <= n; k++) out[k].depth++
    out[at].fence = 'open'
    out[n].fence = 'close'
  }
  return out
}

const decorations = (doc: Text): DecorationSet => {
  const set = new RangeSetBuilder<Decoration>()
  blockLines(doc.iterLines()).forEach(({ depth, fence }, i) => {
    if (!depth) return
    const { from } = doc.line(i + 1)
    // Only the outermost block has round corners: the ground of the others is the same rectangle.
    const edge = fence ? ` cm-block-fence${depth === 1 ? ` cm-block-${fence}` : ''}` : ''
    set.add(from, from, Decoration.line({ class: `cm-block cm-block-${Math.min(depth, DEEPEST)}${edge}` }))
  })
  return set.finish()
}

export const directiveTint: Extension = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = decorations(view.state.doc) }
  update(u: ViewUpdate) { if (u.docChanged) this.decorations = decorations(u.state.doc) }
}, { decorations: v => v.decorations })
