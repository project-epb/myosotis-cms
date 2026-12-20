import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap, placeholder as placeholderExt, type DecorationSet } from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { tags } from '@lezer/highlight'
import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { requestNodes, titleOf, useTreeVersion, wsApi } from '../../store'
import { api } from '../../api'

export interface MarkdownEditorHandle {
  /** Replace the selection (plus `replaceBefore` chars before it) with text and focus the editor. */
  insert: (text: string, replaceBefore?: number) => void
  /** Wrap the selection; with nothing selected, insert `placeholder` wrapped and select it. */
  wrap: (before: string, after: string, placeholder: string) => void
  /** Replace every occurrence of each key with its value in one undoable change. */
  replaceEach: (map: Map<string, string>) => void
  /** Toggle a prefix on every selected line (`# `, `- `, `> `…); other known prefixes are replaced. */
  linePrefix: (prefix: string) => void
  /**
   * Insert a block on its own paragraph. `select` marks a placeholder inside `text` to select afterwards;
   * otherwise the selection, if any, replaces `{sel}`.
   */
  block: (text: string, select?: string) => void
  /**
   * Rewrite a clicked mention as `:page[label]{#id}`, keeping whatever `next` leaves out; an empty label goes back
   * to `:page{#id}` (the live title), `null` deletes it. Does nothing if the mention is no longer there.
   */
  editMention: (m: MentionClick, next: { id?: string, label?: string } | null) => void
}

/** A mention chip the writer clicked. Its range follows later edits (local or remote) until the next click. */
export interface MentionClick {
  id: string
  /** The written text, unescaped; null when the chip shows the live title. */
  label: string | null
  /** Where the chip is on screen now (it moves with scrolling and edits); null when it is not rendered. */
  rect: () => { left: number, top: number, bottom: number } | null
  range: { from: number, to: number }
}

/** A `/` command: typed at the start of a line or after a space, it removes what was typed and runs. */
export interface SlashCommand {
  name: string
  label: string
  /** Extra words that also find it, e.g. Chinese names. */
  keywords?: string
  run: () => void
}

const LINE_PREFIX = /^(#{1,6} |[-*+] \[[ x]\] |[-*+] |\d+\. |> )/

// Same grammar as src/shared/markdown.ts: `:page{#id}` or `:page[label]{#id}`, `![alt](file:id)`. A label may
// backslash-escape `\`, `[` and `]` (the directive label is markdown); that is how the mention menu writes them.
const MENTION_RE = /:page(?:\[((?:\\.|[^\\\]\n])*)\])?\{#([^}\s]+)\}/g
// [text](page:<id>), the markdown-link spelling of a mention. Not after `!` (that would be an image).
const PAGE_LINK_RE = /(?<!!)\[([^\]\n]*)\]\(page:([^)\s]+)\)/g
const FILE_IMAGE_RE = /!\[[^\]\n]*\]\(file:([^)\s]+)\)/g
const DIRECTIVE_LINE_RE = /^\s*:{2,}/
const unescapeLabel = (s: string) => s.replace(/\\(.)/g, '$1')
const escapeLabel = (s: string) => s.replace(/[\\[\]]/g, '\\$&')

/** The mention written exactly over `from..to`, in either spelling. */
function mentionAt(doc: string, from: number, to: number): { id: string, label: string | null } | null {
  const text = doc.slice(from, to)
  for (const re of [MENTION_RE, PAGE_LINK_RE]) {
    const m = new RegExp(`^(?:${re.source})$`).exec(text)
    if (m) return { id: m[2], label: m[1] ? (re === MENTION_RE ? unescapeLabel(m[1]) : m[1]) : null }
  }
  return null
}

const refreshTitles = StateEffect.define<null>()

class MentionWidget extends WidgetType {
  constructor(readonly id: string, readonly label: string | null) { super() }
  eq(other: MentionWidget) { return other.id === this.id && other.label === this.label }
  toDOM() {
    const el = document.createElement('span')
    const title = titleOf(this.id)
    // Unknown yet: ask for it; the cache answering re-renders the chips (refreshTitles).
    if (title === undefined) requestNodes([this.id])
    el.className = title === null ? 'cm-mention cm-mention-red' : 'cm-mention'
    el.textContent = this.label || (title === undefined ? '…' : title || '未命名')
    el.title = title === null ? `页面不存在（${this.id}）` : title ?? ""
    return el
  }
  ignoreEvent() { return false }
}

class ImageWidget extends WidgetType {
  constructor(readonly id: string) { super() }
  eq(other: ImageWidget) { return other.id === this.id }
  toDOM() {
    const wrap = document.createElement('div')
    wrap.className = 'cm-image-preview'
    const img = document.createElement('img')
    img.src = `/files/${this.id}?w=800`
    img.loading = 'lazy'
    img.alt = ''
    wrap.appendChild(img)
    return wrap
  }
}

/**
 * Mentions become atomic chips showing the live page title; images get a preview under their line.
 * Block widgets must come from a state field, not a view plugin, so both live here.
 */
function buildDecorations(state: EditorState): { inline: DecorationSet, blocks: DecorationSet } {
  const inline = new RangeSetBuilder<Decoration>()
  const blocks = new RangeSetBuilder<Decoration>()
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    if (DIRECTIVE_LINE_RE.test(line.text)) inline.add(line.from, line.from, Decoration.line({ class: 'cm-directive-line' }))
    // Both spellings, in document order (RangeSetBuilder needs sorted ranges).
    const mentions = [...line.text.matchAll(MENTION_RE), ...line.text.matchAll(PAGE_LINK_RE)].sort((a, b) => a.index - b.index)
    let lastEnd = -1
    for (const m of mentions) {
      if (m.index < lastEnd) continue
      const from = line.from + m.index
      const label = m[1] ? (m[0].startsWith(':page') ? unescapeLabel(m[1]) : m[1]) : null
      inline.add(from, from + m[0].length, Decoration.replace({ widget: new MentionWidget(m[2], label) }))
      lastEnd = m.index + m[0].length
    }
    const images = [...line.text.matchAll(FILE_IMAGE_RE)]
    for (const m of images) blocks.add(line.to, line.to, Decoration.widget({ widget: new ImageWidget(m[1]), block: true, side: 1 }))
  }
  return { inline: inline.finish(), blocks: blocks.finish() }
}

const decorationField = StateField.define<{ inline: DecorationSet, blocks: DecorationSet }>({
  create: buildDecorations,
  update(value, tr) {
    if (tr.docChanged || tr.effects.some(e => e.is(refreshTitles))) return buildDecorations(tr.state)
    return value
  },
  provide: f => [
    EditorView.decorations.from(f, v => v.inline),
    EditorView.decorations.from(f, v => v.blocks),
    EditorView.atomicRanges.of(view => view.state.field(f).inline),
  ],
})

/** `[[query` completes to a page mention, from the server's title search. */
async function mentionCompletions(ctx: CompletionContext): Promise<CompletionResult | null> {
  const m = ctx.matchBefore(/\[\[[^\]\n]*/)
  if (!m) return null
  const q = m.text.slice(2).trim()
  type Hit = { id: string, title: string, kind: string, path: string[], inTitle: boolean }
  const hits = q ? (await api<Hit[]>(wsApi(`/search?q=${encodeURIComponent(q)}`)).catch(() => [] as Hit[])).filter(h => h.inTitle)
    : (await api<Hit[]>(wsApi('/recent')).catch(() => [] as Hit[]))
  if (ctx.aborted) return null
  const options = hits.slice(0, 50).map(n => ({
    label: n.title || '未命名',
    detail: n.path.at(-1),
    type: n.kind === 'collection' ? 'class' : 'text',
    apply: (view: EditorView, _c: unknown, from: number, to: number) => {
      // Swallow a `]]` the writer already typed.
      const end = view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to
      const text = `:page{#${n.id}}`
      view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.complete' })
    },
  }))
  return { from: m.from, options, filter: false }
}

function slashCompletions(commands: () => SlashCommand[]) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/\/[^\s/]*/)
    if (!m) return null
    // Only at a line start or after whitespace, so paths and URLs (a/b, https://) never trigger it.
    if (m.from > 0 && !/\s/.test(ctx.state.sliceDoc(m.from - 1, m.from))) return null
    const q = m.text.slice(1).toLowerCase()
    const options = commands()
      .filter(c => !q || c.name.includes(q) || c.label.toLowerCase().includes(q) || c.keywords?.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q)))
      .map(c => ({
        label: `/${c.name}`,
        detail: c.label,
        apply: (view: EditorView, _c: unknown, from: number, to: number) => {
          view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from }, userEvent: 'input.complete' })
          c.run()
        },
      }))
    return options.length ? { from: m.from, options, filter: false } : null
  }
}

const highlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.6em', fontWeight: '600' },
  { tag: tags.heading2, fontSize: '1.35em', fontWeight: '600' },
  { tag: tags.heading3, fontSize: '1.15em', fontWeight: '600' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '600' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--accent)' },
  { tag: tags.url, color: 'var(--muted)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', fontSize: '0.88em' },
  { tag: tags.quote, color: 'var(--ink-soft)' },
  // `#`, `**`, `>`, list bullets and the like recede so the prose reads first.
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--muted)' },
])

const theme = EditorView.theme({
  '&': { fontFamily: 'var(--font-body)', fontSize: '1.0625rem', color: 'var(--ink)', background: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.9', overflow: 'visible' },
  '.cm-content': { padding: '0 0 4rem', minHeight: '320px', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { background: 'var(--accent-soft) !important' },
  '.cm-placeholder': { color: 'color-mix(in srgb, var(--muted) 60%, transparent)' },
  '.cm-tooltip': { border: '1px solid var(--line)', background: 'var(--surface)', borderRadius: '8px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.08)', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-sans)', fontSize: '14px', maxHeight: '18em' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { background: 'var(--accent-soft)', color: 'var(--ink)' },
  '.cm-mention': { cursor: 'pointer' },
  '.cm-completionDetail': { marginLeft: '0.75em', color: 'var(--muted)', fontStyle: 'normal', fontSize: '12px' },
})

const MUTED_CARET = '#a3a3a3'

/**
 * The awareness as the editor's remote cursors see it: the user's own other tabs and devices read 「你*」 in a
 * muted colour instead of their own name, since the person typing knows who that is.
 */
function relabelOwn(awareness: Awareness, userId: string): Awareness {
  const getStates = () => {
    const out = new Map<number, Record<string, unknown>>()
    for (const [id, st] of awareness.getStates()) {
      const user = st.user as { id?: string } | undefined
      out.set(id, user?.id === userId ? { ...st, user: { ...user, name: '你*', color: MUTED_CARET, colorLight: MUTED_CARET + '33' } } : st)
    }
    return out
  }
  return new Proxy(awareness, {
    get: (target, prop) => {
      if (prop === 'getStates') return getStates
      const v = Reflect.get(target, prop, target)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}

/**
 * The page body editor, bound to the room's Y.Text: edits from every collaborator merge as they arrive, and
 * undo covers only this tab's own edits.
 */
export const MarkdownEditor = forwardRef<MarkdownEditorHandle, {
  text: Y.Text
  awareness: Awareness
  userId: string
  readOnly?: boolean
  onFiles: (files: File[]) => void
  /** A mention chip was clicked (or tapped); the chip's text is not selected or edited. */
  onMention?: (m: MentionClick) => void
  placeholder?: string
  slash?: SlashCommand[]
}>(function MarkdownEditor({ text, awareness, userId, readOnly, onFiles, onMention, placeholder, slash }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  // Callbacks change every render; the editor is built once and reads them through refs.
  const cb = useRef({ onFiles, onMention, slash })
  cb.current = { onFiles, onMention, slash }
  // The last clicked mention; its range is mapped through every change so a menu action edits the right text.
  const clicked = useRef<MentionClick | null>(null)
  const pages = useTreeVersion()

  useEffect(() => {
    const extensions: Extension[] = [
      yCollab(text, relabelOwn(awareness, userId)),
      keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
      EditorState.readOnly.of(!!readOnly),
      markdown({ base: markdownLanguage }),
      syntaxHighlighting(highlight),
      decorationField,
      autocompletion({ override: [mentionCompletions, slashCompletions(() => cb.current.slash ?? [])], icons: false }),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'off' }),
      placeholderExt(placeholder ?? ''),
      theme,
      EditorView.updateListener.of(u => {
        const m = clicked.current
        if (!m || !u.docChanged) return
        m.range = { from: u.changes.mapPos(m.range.from, 1), to: u.changes.mapPos(m.range.to, -1) }
      }),
      EditorView.domEventHandlers({
        // Mousedown is swallowed so the click neither moves the cursor nor (on phones) raises the keyboard.
        mousedown: e => !!(e.target as HTMLElement).closest?.('.cm-mention') && (e.preventDefault(), true),
        click: (e, v) => {
          const chip = (e.target as HTMLElement).closest?.('.cm-mention')
          if (!chip || !cb.current.onMention) return false
          const pos = v.posAtDOM(chip)
          let hit = null as MentionClick | null
          v.state.field(decorationField).inline.between(pos, pos + 1, (from, to, deco) => {
            if (!(deco.spec.widget instanceof MentionWidget)) return
            const m: MentionClick = { id: deco.spec.widget.id, label: deco.spec.widget.label, range: { from, to }, rect: () => v.coordsAtPos(m.range.from, 1) }
            hit = m
            return false
          })
          if (!hit) return false
          e.preventDefault()
          clicked.current = hit
          cb.current.onMention(hit)
          return true
        },
        paste: e => {
          const files = [...(e.clipboardData?.files ?? [])]
          if (!files.length) return false
          e.preventDefault()
          cb.current.onFiles(files)
          return true
        },
        drop: (e, v) => {
          const files = [...(e.dataTransfer?.files ?? [])]
          if (!files.length) return false
          e.preventDefault()
          const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
          if (pos !== null) v.dispatch({ selection: { anchor: pos } })
          cb.current.onFiles(files)
          return true
        },
      }),
    ]
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: text.toString(), extensions }) })
    view.current = v
    return () => { v.destroy(); view.current = null }
    // Built once per document; every later change, local or remote, flows through yCollab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, awareness, userId, readOnly])

  // Titles live in the page cache; re-render mention chips when it changes.
  useEffect(() => { view.current?.dispatch({ effects: refreshTitles.of(null) }) }, [pages])

  useImperativeHandle(ref, () => ({
    replaceEach(map) {
      const v = view.current
      if (!v || !map.size) return
      const doc = v.state.doc.toString()
      const changes: { from: number, to: number, insert: string }[] = []
      for (const [from, to] of map) for (let i = doc.indexOf(from); i >= 0; i = doc.indexOf(from, i + from.length)) changes.push({ from: i, to: i + from.length, insert: to })
      v.dispatch({ changes })
    },
    insert(text, replaceBefore = 0) {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main
      const start = Math.max(0, from - replaceBefore)
      v.dispatch({ changes: { from: start, to, insert: text }, selection: { anchor: start + text.length }, scrollIntoView: true })
      v.focus()
    },
    wrap(before, after, placeholder) {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main
      const inner = from === to ? placeholder : v.state.sliceDoc(from, to)
      v.dispatch({
        changes: { from, to, insert: before + inner + after },
        selection: { anchor: from + before.length, head: from + before.length + inner.length },
        scrollIntoView: true,
      })
      v.focus()
    },
    linePrefix(prefix) {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main
      const first = v.state.doc.lineAt(from).number, last = v.state.doc.lineAt(to).number
      const lines = Array.from({ length: last - first + 1 }, (_, i) => v.state.doc.line(first + i))
      // Applying the prefix every line already has removes it (toggle); otherwise it replaces theirs.
      const allHave = lines.every(l => l.text.startsWith(prefix))
      const changes = lines.map((l, i) => {
        const old = LINE_PREFIX.exec(l.text)?.[0] ?? ''
        const numbered = /^\d+\. $/.test(prefix) ? `${i + 1}. ` : prefix
        return { from: l.from, to: l.from + old.length, insert: allHave ? '' : numbered }
      })
      // assoc 1: a cursor at the line start (a `/h2` command just removed) ends up after the new prefix.
      const mapped = v.state.selection.map(v.state.changes(changes), 1)
      v.dispatch({ changes, selection: mapped, scrollIntoView: true })
      v.focus()
    },
    editMention(m, next) {
      const v = view.current
      if (!v) return
      const { from, to } = m.range
      const cur = to > from ? mentionAt(v.state.doc.toString(), from, to) : null
      if (!cur || cur.id !== m.id) return
      const id = next?.id ?? cur.id
      const label = next && 'label' in next ? next.label?.trim() || null : cur.label
      const insert = next ? (label ? `:page[${escapeLabel(label)}]{#${id}}` : `:page{#${id}}`) : ''
      v.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: next ? 'input' : 'delete' })
      v.focus()
    },
    block(text, select) {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main
      const selected = v.state.sliceDoc(from, to)
      const body = text.includes('{sel}') ? text.replace('{sel}', selected || (select ?? '')) : text
      const doc = v.state.doc
      const before = doc.sliceString(Math.max(0, from - 2), from)
      const after = doc.sliceString(to, Math.min(doc.length, to + 2))
      const lead = from === 0 ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
      const trail = to === doc.length ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
      const insert = lead + body + trail
      const at = select ? body.indexOf(selected && text.includes('{sel}') ? selected : select) : -1
      const anchor = at >= 0 ? from + lead.length + at : from + lead.length + body.length
      const head = at >= 0 ? anchor + (selected && text.includes('{sel}') ? selected.length : select!.length) : anchor
      v.dispatch({ changes: { from, to, insert }, selection: { anchor, head }, scrollIntoView: true })
      v.focus()
    },
  }), [])

  return <div ref={host} className="cm-host" />
})
