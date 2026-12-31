import { fileUrl, isImageRef, modelSuffix } from '@/shared/model'
import { parseDeck } from '@/shared/slides'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Annotation, Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension, type TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap, tooltips, placeholder as placeholderExt, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { tags } from '@lezer/highlight'
import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import type { ChangeAnchor } from '@/shared/changeRanges'
import { ySyncAnnotation, yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import type { UploadProgress } from '../../api'
import { emojiIconUrl, nodeOf, requestNodes, titleOf, useTreeVersion } from '../../store'
import { pagesTitled } from '../PagePicker'
import { codeStyle } from './codeStyle'
import { directiveColors } from './directiveColors'
import { directiveTint } from './directiveTint'
import { problemMarks } from './markdownProblems'
import { taskBoxes } from './taskBoxes'
import { MENTION_RE, UNKNOWN_PAGE, escapeLabel, unescapeLabel } from '@/shared/mentions'
import { INCLUDE_HEAD_RE, formatInclude, parseInclude, type IncludeParts } from '@/shared/include'
import { FILE_IMAGE_RE, MODE_NAMES, asGallery, emptyGallery, galleries, galleryRange, imageAt, placeFiles, rewriteGalleryHead, rewriteImage, unwrapGallery, type Gallery, type WrittenImage } from '@/shared/gallery-edit'
import type { GallerySettings, ImageSettings } from '@/shared/gallery'
import { includeContainers, includePlace, openContainers, rewriteInclude, roomFor, type IncludeForm, type IncludePlace, type Range } from '@/shared/include-form'

export interface MarkdownEditorHandle {
  /** The editor itself, to measure and scroll. */
  view: () => EditorView | null
  /** Replace the selection (plus `replaceBefore` chars before it) with text and focus the editor. */
  insert: (text: string, replaceBefore?: number) => void
  /** Insert `::include{#ref}` on its own line; the result opens its panel as a clicked chip would. */
  insertInclude: (ref: string) => IncludeClick | null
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
  /**
   * Rewrite a clicked include as `next`, in another form if one is given; null deletes it. What it passes stays
   * (shared/include-form.ts). Does nothing if it is no longer there.
   */
  editInclude: (m: IncludeClick, next: IncludeParts | null, form?: IncludeForm) => void
  /** Insert stored files as Markdown: several images as a gallery, and in a gallery as lines of it. */
  insertFiles: (files: { md: string, image: boolean }[]) => void
  /** Mark the cursor as the place where files being uploaded will go. */
  awaitFiles: () => AwaitedFiles | null
  /** Insert an empty gallery with the cursor in it. */
  insertGallery: () => void
  /** Rewrite a clicked gallery's opening line; `unwrap` leaves its pictures only, `delete` nothing. */
  editGallery: (m: GalleryClick, next: GallerySettings | 'unwrap' | 'delete') => void
  /** Rewrite a clicked image. Does nothing if it is no longer there. */
  editImage: (m: ImageClick, next: ImageSettings & { alt: string }) => void
}

/** A place in the text that waits for uploads. It stays put while the person writes on, and outlives this editor (reading, side by side). */
export interface AwaitedFiles {
  progress: (p: UploadProgress) => void
  /** Puts the files there, as `insertFiles` does, and takes the mark away. */
  done: (files: { md: string, image: boolean }[]) => void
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

/** An include chip the writer clicked: the head as written. Its range follows later edits like a mention's. */
export interface IncludeClick {
  parts: IncludeParts
  place: IncludePlace
  /** Just inserted, not clicked: the panel puts the cursor in its first field. */
  fresh?: boolean
  rect: () => { left: number, top: number, bottom: number } | null
  range: { from: number, to: number }
}

/** A gallery whose chip the writer clicked, at either end. Its range is its opening line's and follows later edits. */
export interface GalleryClick { settings: GallerySettings, rect: IncludeClick['rect'], range: Range }

/** An image whose preview the writer clicked. */
export interface ImageClick extends WrittenImage { inGallery: boolean, rect: IncludeClick['rect'] }

/** A `/` command: typed at the start of a line or after a space, it removes what was typed and runs. */
export interface SlashCommand {
  name: string
  label: string
  /** Extra words that also find it, e.g. Chinese names. */
  keywords?: string
  run: () => void
}

const LINE_PREFIX = /^(#{1,6} |[-*+] \[[ x]\] |[-*+] |\d+\. |> )/

// Mentions follow src/shared/mentions.ts; images are `![alt](upload:id)`.
// [text](page:<id>), the markdown-link spelling of a mention. Not after `!` (that would be an image).
const PAGE_LINK_RE = /(?<!!)\[([^\]\n]*)\]\(page:([^)\s]+)\)/g
const DIRECTIVE_LINE_RE = /^\s*:{2,}/
const BLOCK_START_RE = /^\s*(?:(?:>|[-*+]|\d+[.)])\s+)*$/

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
/** What was typed by hand and is still shown as text becomes chips. */
const settle = StateEffect.define<null>()

class MentionWidget extends WidgetType {
  /** Compared too: a title that arrives or changes must redraw the chip. */
  readonly title: string | null | undefined
  constructor(readonly id: string, readonly label: string | null) { super(); this.title = titleOf(id) }
  eq(other: MentionWidget) { return other.id === this.id && other.label === this.label && other.title === this.title }
  toDOM() {
    const el = document.createElement('span')
    const title = this.title
    // Unknown yet: ask for it; the cache answering re-renders the chips (refreshTitles).
    if (title === undefined) requestNodes([this.id])
    el.className = title === null ? 'cm-mention cm-mention-red' : 'cm-mention'
    el.textContent = this.label || (title === null ? UNKNOWN_PAGE : title === undefined ? '…' : title || '未命名')
    el.title = title === null ? `页面不存在或无权查看（${this.id}）` : title ?? ""
    return el
  }
  ignoreEvent() { return false }
}

const svg = (paths: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths.map(d => `<path d="${d}"/>`).join('')}</svg>`
// lucide puzzle, paintbrush, workflow and file-text, as in the sidebar.
const PUZZLE = svg(['M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z'])
const PAINTBRUSH = svg(['m14.622 17.897-10.68-2.913', 'M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z', 'M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15'])
const WORKFLOW = svg(['M5 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M7 11v4a2 2 0 0 0 2 2h4', 'M15 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z'])
const PRESENTATION = svg(['M2 3h20', 'M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3', 'm7 21 5-5 5 5'])
const FILE_TEXT = svg(['M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z', 'M14 2v5a1 1 0 0 0 1 1h5', 'M10 9H8', 'M16 13H8', 'M16 17H8'])

/** An include head (`::include{#job lv="3"}`) as a chip: the page's icon and title, then the props written. */
class IncludeWidget extends WidgetType {
  /** What the chip shows of the page; compared too, as in MentionWidget. */
  readonly title: string | null | undefined
  readonly look: string
  constructor(readonly parts: IncludeParts) {
    super()
    const node = nodeOf(parts.ref)
    this.title = titleOf(parts.ref)
    this.look = JSON.stringify([this.title, node?.icon, node?.contentModel])
  }
  eq(other: IncludeWidget) { return other.look === this.look && JSON.stringify(other.parts) === JSON.stringify(this.parts) }
  toDOM() {
    const { ref, props, label } = this.parts
    const node = nodeOf(ref)
    const title = this.title
    if (title === undefined) requestNodes([ref])
    const el = document.createElement('span')
    el.className = title === null ? 'cm-include cm-include-red' : 'cm-include'
    const icon = document.createElement('span')
    icon.className = 'cm-include-icon'
    const drawn = node?.icon && emojiIconUrl(node.icon)
    if (drawn) Object.assign(icon.appendChild(new Image(14, 14)), { src: drawn, alt: node.icon })
    else if (node?.icon && !isImageRef(node.icon)) icon.textContent = node.icon
    else icon.innerHTML = node?.contentModel === 'tsx' ? PUZZLE : node?.contentModel === 'css' ? PAINTBRUSH : node?.contentModel === 'canvas' ? WORKFLOW : node?.contentModel === 'slides' ? PRESENTATION : FILE_TEXT
    el.appendChild(icon)
    el.appendChild(document.createTextNode(title === null ? `找不到「${ref}」` : title === undefined ? '…' : title || '未命名'))
    const suffix = node ? modelSuffix(node) : ''
    if (suffix) {
      const span = document.createElement('span')
      span.className = 'cm-include-suffix'
      span.textContent = suffix
      el.appendChild(span)
    }
    const extra = [...(label !== null ? [`[${label}]`] : []), ...Object.entries(props).map(([k, v]) => `${k}=${v}`)]
    if (extra.length) {
      const span = document.createElement('span')
      span.className = 'cm-include-props'
      span.textContent = extra.join('  ')
      el.appendChild(span)
    }
    el.title = title === null ? `页面不存在或无权查看（${ref}）` : `嵌入：${ref}`
    return el
  }
  ignoreEvent() { return false }
}

const IMAGES = svg(['m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16', 'M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2', 'M10 2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z'])

/** The opening line of a gallery as a chip: how it is laid out, and its caption. */
class GalleryWidget extends WidgetType {
  constructor(readonly settings: GallerySettings) { super() }
  eq(other: GalleryWidget) { return JSON.stringify(other.settings) === JSON.stringify(this.settings) }
  toDOM() {
    const { mode, caption } = this.settings
    const el = document.createElement('span'), icon = document.createElement('span'), more = document.createElement('span')
    el.className = 'cm-include cm-gallery'
    icon.className = 'cm-include-icon'
    icon.innerHTML = IMAGES
    more.className = 'cm-gallery-mode'
    more.textContent = [MODE_NAMES[mode], caption].filter(Boolean).join(' · ')
    for (const part of [icon, document.createTextNode('图集'), more]) el.appendChild(part)
    el.title = '图集：点开可以换排法'
    return el
  }
  ignoreEvent() { return false }
}

/** The closing `:::` of a gallery, as a chip like its head. */
class GalleryEndWidget extends WidgetType {
  eq() { return true }
  toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-include cm-include-end'
    el.textContent = '图集到此结束'
    return el
  }
  ignoreEvent() { return false }
}

/** The closing `:::` of an include, as a chip like its head: left as it is, it looks like a line too many. */
class IncludeEndWidget extends WidgetType {
  readonly title: string | null | undefined
  constructor(readonly id: string) { super(); this.title = titleOf(id) }
  eq(other: IncludeEndWidget) { return other.id === this.id && other.title === this.title }
  toDOM() {
    const el = document.createElement('span')
    const title = this.title
    el.className = 'cm-include cm-include-end'
    el.textContent = `${title === null ? '嵌入' : title === undefined ? '…' : title || '未命名'} 到此结束`
    el.title = '到这里为止的正文传给它'
    return el
  }
  ignoreEvent() { return false }
}

/** An uploaded image under the line it is written on; in a gallery small and at the line's end, so that many stay short. */
class ImageWidget extends WidgetType {
  /** `nth` image of its line, to find it again when it is clicked. */
  constructor(readonly id: string, readonly nth: number, readonly small: boolean) { super() }
  eq(other: ImageWidget) { return other.id === this.id && other.nth === this.nth && other.small === this.small }
  toDOM() {
    const wrap = document.createElement(this.small ? 'span' : 'div')
    wrap.className = this.small ? 'cm-image-thumb' : 'cm-image-preview'
    const img = document.createElement('img')
    img.src = fileUrl(this.id, this.small ? 320 : 800)
    img.loading = 'lazy'
    img.alt = ''
    img.dataset.nth = String(this.nth)
    wrap.appendChild(img)
    return wrap
  }
  ignoreEvent() { return false }
}

/** Files on their way, under the line they will go to. Only this person sees it. */
class UploadWidget extends WidgetType {
  constructor(readonly p: UploadProgress) { super() }
  eq(other: UploadWidget) { return other.p === this.p }
  toDOM() {
    const el = document.createElement('div'), label = document.createElement('span'), bar = document.createElement('div')
    el.className = 'cm-upload'
    bar.className = 'cm-upload-bar'
    bar.setAttribute('role', 'progressbar')
    bar.setAttribute('aria-label', '上传进度')
    bar.appendChild(document.createElement('div'))
    for (const part of [label, bar]) el.appendChild(part)
    this.updateDOM(el)
    return el
  }
  /** The same bar moves on, instead of a new one at every step. */
  updateDOM(el: HTMLElement) {
    const { at, of, part } = this.p, bar = el.lastElementChild as HTMLElement, percent = Math.round(part * 100)
    el.firstElementChild!.textContent = of > 1 ? `正在上传 ${at} / ${of}` : '正在上传'
    bar.setAttribute('aria-valuenow', String(percent))
    ;(bar.firstElementChild as HTMLElement).style.width = `${percent}%`
    return true
  }
  ignoreEvent() { return true }
}
interface ShownUpload { key: object, at: number, p: UploadProgress }
/** Shows an upload, moves it on, or with no progress takes it away. */
const showUpload = StateEffect.define<{ key: object, at: number, p: UploadProgress | null }>()
const uploads = StateField.define<ShownUpload[]>({
  create: () => [],
  update(shown, tr) {
    if (tr.docChanged && shown.length) shown = shown.map(u => ({ ...u, at: tr.changes.mapPos(u.at, -1) }))
    for (const { value: { key, at, p } } of tr.effects.filter(e => e.is(showUpload))) {
      const next = p && { key, at, p }
      shown = next && shown.some(u => u.key === key) ? shown.map(u => u.key === key ? next : u) : [...shown.filter(u => u.key !== key), ...(next ? [next] : [])]
    }
    return shown
  },
  provide: f => EditorView.decorations.compute([f, 'doc'], state => Decoration.set(
    state.field(f).map(u => Decoration.widget({ widget: new UploadWidget(u.p), block: true, side: 2 }).range(state.doc.lineAt(u.at).to)), true)),
})

interface Decorations { inline: DecorationSet, blocks: DecorationSet, /** Where what could be a chip starts, but is being typed. */ typing: Set<number> }

/**
 * Mentions become atomic chips showing the live page title, includes and galleries chips that open a panel; images get
 * a preview. Block widgets must come from a state field, not a view plugin, so all live here.
 *
 * `typed` says that an include or an end of a gallery is being written by hand: it stays text, and so does its other end.
 */
function buildDecorations(state: EditorState, typed: (from: number, to: number) => boolean = () => false): Decorations {
  const inline = new RangeSetBuilder<Decoration>()
  const blocks = new RangeSetBuilder<Decoration>()
  const typing = new Set<number>()
  const isTyped = ({ from, to }: Range) => typed(from, to) && !!typing.add(from)
  const text = state.doc.toString()
  // The includes around content and the galleries, by the lines they open and close on.
  const ends = new Map<number, Range & { widget: WidgetType }>(), opens = new Map<number, Gallery | null>(), plain = new Set<number>()
  // One without an end holds everything after it. Its pictures are small already, or the text would jump when the end is typed.
  const pictures: Range[] = []
  for (const { close, to, ...c } of openContainers(text)) {
    if (c.name === 'gallery') pictures.push({ from: c.open.from, to })
    const gallery = close && asGallery(text, { ...c, close })
    if (c.name === 'gallery' && !gallery) continue
    const head = gallery?.head ?? { from: c.open.from, to: c.open.from + (/^:+include(?:\[[^\]\n]*\])?\{[^}\n]*\}/.exec(text.slice(c.open.from))?.[0].length ?? 0) }
    // Both are asked: each remembers itself.
    const waits = [head, ...(close ? [close] : [])].filter(isTyped).length > 0
    if (!close || waits) { plain.add(c.open.from); continue }
    opens.set(state.doc.lineAt(c.open.from).from, gallery)
    ends.set(state.doc.lineAt(close.from).from, { ...close, widget: gallery ? new GalleryEndWidget() : new IncludeEndWidget(c.id) })
  }
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    const end = ends.get(line.from)
    const gallery = opens.get(line.from)
    if (DIRECTIVE_LINE_RE.test(line.text)) inline.add(line.from, line.from, Decoration.line({ class: 'cm-directive-line' }))
    if (end) inline.add(end.from, end.to, Decoration.replace({ widget: end.widget }))
    if (gallery) { inline.add(gallery.head.from, gallery.head.to, Decoration.replace({ widget: new GalleryWidget(gallery.settings) })); continue }
    // Mentions in both spellings and include heads, in document order (RangeSetBuilder needs sorted ranges).
    const chips = [
      ...[...line.text.matchAll(MENTION_RE), ...line.text.matchAll(PAGE_LINK_RE)].map(m => ({ m, include: false })),
      ...[...line.text.matchAll(INCLUDE_HEAD_RE)].map(m => ({ m, include: true })),
    ].sort((a, b) => a.m.index - b.m.index)
    let lastEnd = -1
    for (const { m, include } of chips) {
      if (m.index < lastEnd) continue
      const from = line.from + m.index, to = from + m[0].length
      let widget: WidgetType
      if (include) {
        // Leaf and container heads only count at the start of a line, a list item or a quote, as the parser reads them.
        if (m[1].length > 1 && !BLOCK_START_RE.test(line.text.slice(0, m.index))) continue
        const parts = parseInclude(m[0])
        if (!parts || plain.has(from) || (m[1].length < 3 && isTyped({ from, to }))) continue
        widget = new IncludeWidget(parts)
      } else {
        const label = m[1] ? (m[0].startsWith(':page') ? unescapeLabel(m[1]) : m[1]) : null
        widget = new MentionWidget(m[2], label)
      }
      inline.add(from, to, Decoration.replace({ widget }))
      lastEnd = m.index + m[0].length
    }
    let nth = 0
    const small = pictures.some(p => p.from < line.from && line.from <= p.to)
    for (const m of line.text.matchAll(FILE_IMAGE_RE)) {
      ;(small ? inline : blocks).add(line.to, line.to, Decoration.widget({ widget: new ImageWidget(m[2], nth++, small), block: !small, side: 1 }))
    }
  }
  return { inline: inline.finish(), blocks: blocks.finish(), typing }
}

/** A chip of an include or a gallery, either end; mentions and pictures are not. */
const isBlockChip = (d: Decoration) => [IncludeWidget, IncludeEndWidget, GalleryWidget, GalleryEndWidget].some(w => d.spec.widget instanceof w)

const decorationField = StateField.define<Decorations>({
  create: state => buildDecorations(state),
  update(value, tr) {
    if (tr.effects.some(e => e.is(settle))) return buildDecorations(tr.state)
    const line = tr.state.doc.lineAt(tr.state.selection.main.head)
    const left = [...value.typing].some(at => { const now = tr.changes.mapPos(at, 1); return now < line.from || now > line.to })
    if (!tr.docChanged && !left && !tr.effects.some(e => e.is(refreshTitles))) return value
    // Typed on the line the cursor is on, it waits for the cursor to leave. What was a chip before and is untouched stays
    // one, whatever is typed beside it; what a menu, a panel or somebody else put there is one at once.
    const byHand = tr.docChanged && (tr.isUserEvent('input.type') || tr.isUserEvent('delete'))
    const back = tr.changes.invertedDesc
    return buildDecorations(tr.state, (from, to) => {
      if (from < line.from || to > line.to) return false
      const was = { from: back.mapPos(from, 1), to: back.mapPos(to, -1) }
      if (value.typing.has(was.from)) return true
      if (!byHand) return false
      let chip = false
      value.inline.between(was.from, was.to, (a, b, d) => { chip ||= a === was.from && b === was.to && isBlockChip(d) })
      return !chip || tr.startState.sliceDoc(was.from, was.to) !== tr.state.sliceDoc(from, to)
    })
  },
  provide: f => [
    EditorView.decorations.from(f, v => v.inline),
    EditorView.decorations.from(f, v => v.blocks),
    EditorView.atomicRanges.of(view => view.state.field(f).inline),
  ],
})

/** The include whose head is at `from`, or, for the chip of its closing `:::`, ends there. */
function includeAt(state: EditorState, from: number, widget?: WidgetType): { parts: IncludeParts, place: IncludePlace, range: Range } | null {
  const doc = state.doc.toString()
  const at = widget instanceof IncludeEndWidget ? includeContainers(doc).find(c => c.close.from === from)?.open.from : from
  if (at === undefined) return null
  const line = state.doc.lineAt(at)
  const m = [...line.text.matchAll(INCLUDE_HEAD_RE)].find(m => line.from + m.index === at)
  const parts = m && parseInclude(m[0])
  if (!parts) return null
  const range = { from: at, to: at + m[0].length }
  return { parts, place: includePlace(doc, range, parts), range }
}

/** The gallery one of whose chips is at `at`. */
const galleryAt = (doc: string, at: number) => galleries(doc).find(g => g.head.from === at || g.close.from === at) ?? null

/** Says that a change has made its own room among the containers around it. */
const roomMade = Annotation.define<true>()

/**
 * Keeps the two ends of an include around content, or of a gallery, together, whatever key or menu an edit comes from:
 * deleting the whole of just one removes the other too and leaves the content, and colons written inside do not become its
 * end. Deleting part of one is only that. Others' edits, and undo, have been through this already.
 */
const includeEnds = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || tr.annotation(ySyncAnnotation) || tr.annotation(roomMade)) return tr
  const doc = tr.startState.doc.toString()
  if (!/:::(?:include|gallery)/.test(doc)) return tr
  const edits: (Range & { inserted: number, lines: Range })[] = []
  tr.changes.iterChanges((from, to, fromB, toB, text) => edits.push({ from, to, inserted: text.length, lines: { from: tr.newDoc.lineAt(fromB).number, to: tr.newDoc.lineAt(toB).number } }))

  const [e] = edits
  if (edits.length === 1 && !e.inserted) {
    for (const c of includeContainers(doc)) {
      const at = [c.open.from, c.close.from].find(p => p >= e.from && p < e.to)
      const hit = at === undefined ? null : includeAt(tr.startState, c.open.from)
      if (!hit) continue
      const chip = at === c.open.from ? hit.range : c.close
      if (doc.slice(e.from, chip.from).trim() || e.to < chip.to || doc.slice(chip.to, e.to).trim()) continue
      const r = rewriteInclude(doc, hit.range, hit.parts, null)
      if (r) return { changes: r.changes, selection: { anchor: r.cursor }, userEvent: 'delete', scrollIntoView: true }
    }
    for (const g of galleries(doc)) {
      const chip = [g.head, g.close].find(c => c.from >= e.from && c.from < e.to)
      if (!chip || doc.slice(e.from, chip.from).trim() || e.to < chip.to || doc.slice(chip.to, e.to).trim()) continue
      const r = unwrapGallery(doc, g)
      if (r) return { changes: r.changes, selection: { anchor: r.cursor }, userEvent: 'delete', scrollIntoView: true }
    }
    return tr
  }
  const room = edits.flatMap(e => {
    let size = 0
    for (let n = e.lines.from; e.inserted && n <= e.lines.to; n++) size = Math.max(size, /^[\s>]*(:{3,})\s*$/.exec(tr.newDoc.line(n).text)?.[1].length ?? 0)
    return size ? roomFor(doc, e.from, size) : []
  })
  return room.length ? [tr, { changes: room }] : tr
})

/** `[[query` completes to a page mention, from the server's title search. */
async function mentionCompletions(ctx: CompletionContext): Promise<CompletionResult | null> {
  const m = ctx.matchBefore(/\[\[[^\]\n]*/)
  if (!m) return null
  const q = m.text.slice(2).trim()
  const hits = await pagesTitled(q).catch(() => [])
  if (ctx.aborted) return null
  const options = hits.slice(0, 50).map(n => ({
    label: n.title || '未命名',
    detail: n.path?.at(-1),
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
  { tag: tags.link, color: 'var(--myo-accent)' },
  { tag: tags.url, color: 'var(--myo-muted)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', fontSize: '0.88em' },
  { tag: tags.quote, color: 'var(--myo-ink-soft)' },
  // `#`, `**`, `>`, list bullets and the like recede so the prose reads first.
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--myo-muted)' },
])

/** Bare Markdown: every character as it is stored, one size, the marks in faint colours. */
const sourceHighlight = HighlightStyle.define([
  { tag: [tags.heading, tags.link], color: 'var(--myo-accent)' },
  { tag: [tags.url, tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--myo-muted)' },
  { tag: [tags.quote, tags.monospace], color: 'var(--myo-ink-soft)' },
])
const sourceTheme = EditorView.theme({
  '&': { fontFamily: 'var(--font-mono)', fontSize: '0.875rem' },
  '.cm-scroller': { lineHeight: '1.75' },
})

const theme = EditorView.theme({
  '&': { fontFamily: 'var(--font-body)', fontSize: '1.0625rem', color: 'var(--myo-ink)', background: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.9', overflow: 'visible' },
  '.cm-content': { padding: '0 0 4rem', minHeight: '320px', caretColor: 'var(--myo-accent)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--myo-accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { background: 'var(--myo-accent-soft) !important' },
  '.cm-placeholder': { color: 'color-mix(in srgb, var(--myo-muted) 60%, transparent)' },
  '.cm-tooltip': { border: '1px solid var(--myo-line)', background: 'var(--myo-surface)', borderRadius: '8px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.08)', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-sans)', fontSize: '14px', maxHeight: '18em' },
  '.cm-diagnostic': { padding: '6px 10px', borderLeft: '3px solid orange', fontFamily: 'var(--font-sans)', fontSize: '13px', lineHeight: '1.6', width: 'max-content', maxWidth: 'min(32rem, 100vw - 2rem)' },
  '.cm-diagnostic code': { fontFamily: 'var(--font-mono)', fontSize: '0.92em', fontVariantLigatures: 'none', padding: '1px 5px', borderRadius: '4px', background: 'color-mix(in srgb, var(--myo-ink) 10%, transparent)' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { background: 'var(--myo-accent-soft)', color: 'var(--myo-ink)' },
  '.cm-mention': { cursor: 'pointer' },
  '.cm-completionDetail': { marginLeft: '0.75em', color: 'var(--myo-muted)', fontStyle: 'normal', fontSize: '12px' },
})

const MUTED_CARET = '#a3a3a3'

/**
 * The awareness as the editor's remote cursors see it: the user's own other tabs and devices read 「你*」 in a
 * muted colour instead of their own name, since the person typing knows who that is. An agent's changes become one
 * selection each: the editor draws one per client, so they pass as clients of their own.
 */
export function relabelOwn(awareness: Awareness, userId: string): Awareness {
  const getStates = () => {
    const out = new Map<number, Record<string, unknown>>()
    for (const [id, st] of awareness.getStates()) {
      const user = st.user as { id?: string } | undefined
      const changes = st.changes as ChangeAnchor[] | undefined
      if (changes) { changes.forEach((cursor, i) => out.set(-(id * 100 + i + 1), { user, cursor })); continue }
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
const settingLine = Decoration.line({ class: 'cm-slide-settings' })
const settingLines = (state: EditorState) => Decoration.set(parseDeck(state.doc.toString()).slides.flatMap(s =>
  Array.from({ length: s.contentStart - s.start }, (_, i) => settingLine.range(state.doc.line(s.start + i + 1).from))))
/** Each slide's frontmatter, set apart from its text. */
const slideSettings: Extension = [
  StateField.define({ create: settingLines, update: (v, tr) => tr.docChanged ? settingLines(tr.state) : v, provide: f => EditorView.decorations.from(f) }),
  EditorView.theme({ '.cm-slide-settings, .cm-slide-settings *': { fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: '400', color: 'var(--myo-muted)' } }),
]

/** Tooltips go under their line where there is no room between it and `top`: the bars are over the editor. */
export const tooltipsBelow = (top: () => number) => tooltips({ tooltipSpace: () => ({ top: top(), left: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight }) })

export const MarkdownEditor = forwardRef<MarkdownEditorHandle, {
  text: Y.Text
  awareness: Awareness
  userId: string
  readOnly?: boolean
  onFiles: (files: File[]) => void
  /** A mention chip was clicked (or tapped); the chip's text is not selected or edited. */
  onMention?: (m: MentionClick) => void
  /** An include chip was clicked. */
  onInclude?: (m: IncludeClick) => void
  onGallery?: (m: GalleryClick) => void
  /** An image's preview was clicked. */
  onImage?: (m: ImageClick) => void
  placeholder?: string
  slash?: SlashCommand[]
  /** Shows the Markdown as it is stored, without chips and previews. May change at any time. */
  source?: boolean
  /** The editor sits in something scaled and clipped (a canvas): its menus are placed in the page instead. */
  scaled?: boolean
  /** Takes the focus when it opens, with the caret at the end. */
  autoFocus?: boolean
  /** The body is slides: `---` cuts, and never makes a heading of the line above it. Fixed when it opens. */
  slides?: boolean
  /** The line the cursor is on, from 0. */
  onCursor?: (line: number) => void
  onUpdate?: (u: ViewUpdate) => void
  /** Down to where, in the window, bars cover the text. Tooltips stay below it. */
  covered?: () => number
}>(function MarkdownEditor({ text, awareness, userId, readOnly, onFiles, onMention, onInclude, onGallery, onImage, placeholder, slash, source, scaled, autoFocus, onCursor, onUpdate, covered, slides }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  // Callbacks change every render; the editor is built once and reads them through refs.
  const cb = useRef({ onFiles, onMention, onInclude, onGallery, onImage, slash, onCursor, onUpdate, covered })
  cb.current = { onFiles, onMention, onInclude, onGallery, onImage, slash, onCursor, onUpdate, covered }
  // The last clicked chip; its range is mapped through every change so a menu action edits the right text.
  const clicked = useRef<{ range: { from: number, to: number } } | null>(null)
  const pages = useTreeVersion()
  const undo = useRef<Y.UndoManager | null>(null)
  const look = useRef<{ part: Compartment, of: (source: boolean) => Extension, source: boolean } | null>(null)
  /** One step of undo of its own, whatever was typed just before and after. */
  const step = (v: EditorView, spec: TransactionSpec) => { undo.current?.stopCapturing(); v.dispatch(spec); undo.current?.stopCapturing() }

  useEffect(() => {
    const undoManager = undo.current = new Y.UndoManager(text)
    // What undo brings back was a chip.
    undoManager.on('stack-item-popped', () => view.current?.dispatch({ effects: settle.of(null) }))
    /**
     * Backspace right after an include's or gallery's chip, or Delete right before one, takes one character of its source:
     * it is text again. A chip is atomic, so left to the default keys it would go whole, as mentions do.
     */
    const erase = (back: boolean) => (v: EditorView) => {
      const { ranges, main: { empty, head } } = v.state.selection
      if (ranges.length > 1 || !empty || v.state.readOnly) return false
      let chip = false
      v.state.field(decorationField).inline.between(head, head, (from, to, d) => { chip ||= isBlockChip(d) && (back ? to : from) === head })
      if (!chip) return false
      undoManager.stopCapturing()
      v.dispatch({ changes: back ? { from: head - 1, to: head } : { from: head, to: head + 1 }, userEvent: back ? 'delete.backward' : 'delete.forward', scrollIntoView: true })
      return true
    }
    // Everything that differs between the two looks, the keys of chips among it. Swapped in place (Compartment): the
    // cursor, the selection and undo know nothing of it.
    const dressed: Extension = [
      keymap.of([
        { key: 'Backspace', run: erase(true), shift: erase(true) }, { mac: 'Ctrl-h', run: erase(true) },
        { key: 'Delete', run: erase(false) }, { mac: 'Ctrl-d', run: erase(false) },
      ]),
      syntaxHighlighting(highlight),
      syntaxHighlighting(codeStyle),
      decorationField,
      directiveTint,
      directiveColors,
      taskBoxes(() => undoManager.stopCapturing()),
      EditorView.focusChangeEffect.of((_, focusing) => focusing ? null : settle.of(null)),
      includeEnds,
    ]
    const bare: Extension = [syntaxHighlighting(sourceHighlight), sourceTheme]
    look.current = { part: new Compartment(), of: source => source ? bare : dressed, source: !!source }
    const extensions: Extension[] = [
      yCollab(text, relabelOwn(awareness, userId), { undoManager }),
      look.current.part.of(look.current.of(!!source)),
      keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
      EditorState.readOnly.of(!!readOnly),
      markdown({ base: markdownLanguage, /* Each loads when a code block names it. */ codeLanguages: languages, extensions: slides ? { remove: ['SetextHeading'] } : [] }),
      slides ? slideSettings : [],
      readOnly ? [] : problemMarks(!!slides),
      autocompletion({ override: [mentionCompletions, slashCompletions(() => cb.current.slash ?? [])], icons: false }),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: 'false', autocapitalize: 'off' }),
      placeholderExt(placeholder ?? ''),
      scaled ? tooltips({ position: 'fixed', parent: document.body }) : [],
      covered ? tooltipsBelow(() => cb.current.covered!()) : [],
      theme,
      uploads,
      EditorView.updateListener.of(u => {
        if (u.selectionSet || u.docChanged) cb.current.onCursor?.(u.state.doc.lineAt(u.state.selection.main.head).number - 1)
        cb.current.onUpdate?.(u)
        const m = clicked.current
        if (!m || !u.docChanged) return
        m.range = { from: u.changes.mapPos(m.range.from, 1), to: u.changes.mapPos(m.range.to, -1) }
      }),
      EditorView.domEventHandlers({
        // Mousedown is swallowed so the click neither moves the cursor nor (on phones) raises the keyboard.
        mousedown: e => !!(e.target as HTMLElement).closest?.('.cm-mention, .cm-include, [data-nth]') && (e.preventDefault(), true),
        click: (e, v) => {
          const picture = (e.target as HTMLElement).closest?.<HTMLElement>('[data-nth]')
          if (picture) {
            const line = v.state.doc.lineAt(v.posAtDOM(picture)), written = [...line.text.matchAll(FILE_IMAGE_RE)][Number(picture.dataset.nth)]
            const doc = v.state.doc.toString(), image = written && imageAt(doc, line.from + written.index)
            if (!image || !cb.current.onImage) return false
            e.preventDefault()
            // The preview is drawn anew when the text changes; its line stays.
            const m: ImageClick = { ...image, inGallery: galleries(doc).some(g => g.open.from < image.range.from && image.range.from < g.close.from), rect: () => picture.isConnected ? picture.getBoundingClientRect() : v.coordsAtPos(m.range.from, 1) }
            clicked.current = m
            cb.current.onImage(m)
            return true
          }
          const opened = (e.target as HTMLElement).closest?.('.cm-include')
          const gallery = opened && galleryAt(v.state.doc.toString(), v.posAtDOM(opened))
          if (gallery && cb.current.onGallery) {
            e.preventDefault()
            const m: GalleryClick = { settings: gallery.settings, range: gallery.head, rect: () => opened.isConnected ? opened.getBoundingClientRect() : v.coordsAtPos(m.range.from, 1) }
            clicked.current = m
            cb.current.onGallery(m)
            return true
          }
          const include = (e.target as HTMLElement).closest?.('.cm-include')
          if (include && cb.current.onInclude) {
            const pos = v.posAtDOM(include)
            let hit = null as IncludeClick | null
            v.state.field(decorationField).inline.between(pos, pos + 1, (from, to, deco) => {
              const w = deco.spec.widget
              const found = w instanceof IncludeWidget || w instanceof IncludeEndWidget ? includeAt(v.state, from, w) : null
              if (!found) return
              // Beside the chip that was clicked: the head of a long one may be off the screen.
              const m: IncludeClick = { ...found, rect: () => include.isConnected ? include.getBoundingClientRect() : v.coordsAtPos(m.range.from, 1) }
              hit = m
              return false
            })
            if (!hit) return false
            e.preventDefault()
            clicked.current = hit
            cb.current.onInclude(hit)
            return true
          }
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
    if (autoFocus) { v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus() }
    return () => { v.destroy(); view.current = null; undo.current = null }
    // Built once per document; every later change, local or remote, flows through yCollab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, awareness, userId, readOnly])

  useEffect(() => {
    const v = view.current, l = look.current
    if (!v || !l || l.source === !!source) return
    l.source = !!source
    // Lines change height: what is being read, the cursor if it is in sight, stays where it is on the screen.
    let box: Element | null = v.dom
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
    const page = !box || box === document.body || box === document.documentElement
    const top = page ? 0 : box!.getBoundingClientRect().top, bottom = page ? window.innerHeight : top + box!.clientHeight
    const covered = top + 100 // The page's bar and the toolbar.
    const caret = v.coordsAtPos(v.state.selection.main.head)
    const at = caret && caret.top > covered && caret.bottom < bottom ? v.state.selection.main.head
      : v.posAtCoords({ x: v.contentDOM.getBoundingClientRect().left + 1, y: Math.max(covered, v.contentDOM.getBoundingClientRect().top + 1) }, false)
    const place = v.coordsAtPos(at)
    v.dispatch({ effects: [l.part.reconfigure(l.of(!!source)), ...(place ? [EditorView.scrollIntoView(at, { y: 'start', yMargin: place.top - top })] : [])] })
  }, [source])

  // Titles live in the page cache; re-render chips when it changes.
  useEffect(() => { view.current?.dispatch({ effects: refreshTitles.of(null) }) }, [pages])

  useImperativeHandle(ref, () => ({
    view: () => view.current,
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
    insertInclude(ref) {
      const v = view.current
      if (!v) return null
      const parts: IncludeParts = { colons: '::', ref, props: {}, label: null }
      const head = formatInclude(parts)
      const { from, to } = v.state.selection.main
      v.dispatch({ changes: { from, to, insert: `\n${head}\n` }, selection: { anchor: from + head.length + 2 }, scrollIntoView: true })
      v.focus()
      const range = { from: from + 1, to: from + 1 + head.length }
      const m: IncludeClick = { parts, place: includePlace(v.state.doc.toString(), range, parts), fresh: true, range, rect: () => v.coordsAtPos(m.range.from, 1) }
      clicked.current = m
      return m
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
    editInclude(m, next, form) {
      const v = view.current
      if (!v) return
      const { from, to } = m.range
      const cur = to > from ? parseInclude(v.state.sliceDoc(from, to)) : null
      if (!cur || cur.ref !== m.parts.ref) return
      // The text around it may have changed since the panel opened: then its parameters are saved, in the form it has.
      const doc = v.state.doc.toString(), r = rewriteInclude(doc, { from, to }, cur, next, form) ?? rewriteInclude(doc, { from, to }, cur, next)
      if (!r) return
      v.dispatch({ changes: r.changes, selection: { anchor: r.cursor }, userEvent: next ? 'input' : 'delete' })
      v.focus()
    },
    insertFiles(files) {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main
      const text = files.map(f => f.md + '\n').join('')
      const r = placeFiles(v.state.doc.toString(), { from, to }, files) ?? { changes: [{ from, to, insert: text }], cursor: from + text.length }
      v.dispatch({ changes: r.changes, selection: { anchor: r.cursor }, annotations: roomMade.of(true), userEvent: 'input', scrollIntoView: true })
      v.focus()
    },
    awaitFiles() {
      const v = view.current
      if (!v) return null
      const { from, to } = v.state.selection.main, key = {}
      // To the text on the left, so that writing on from here leaves the place where it is.
      const [start, end] = [from, to].map(i => Y.createRelativePositionFromTypeIndex(text, i, -1))
      const place = () => {
        const at = (p: Y.RelativePosition) => Y.createAbsolutePositionFromRelativePosition(p, text.doc!)?.index ?? text.length
        return { from: Math.min(at(start), at(end)), to: at(end) }
      }
      v.focus()
      return {
        progress: p => { if (view.current) view.current.dispatch({ effects: showUpload.of({ key, at: place().from, p }) }) },
        done(files) {
          const v = view.current, at = place(), doc = text.toString()
          const effects = showUpload.of({ key, at: at.from, p: null })
          if (!files.length) { v?.dispatch({ effects }); return }
          const md = files.map(f => f.md + '\n').join('')
          const r = placeFiles(doc, at, files) ?? { changes: [{ ...at, insert: md }], cursor: at.from + md.length }
          if (!v) {
            text.doc!.transact(() => { for (const c of [...r.changes].sort((a, b) => b.from - a.from)) { text.delete(c.from, c.to - c.from); text.insert(c.from, c.insert) } })
            return
          }
          // The cursor goes on only if it waited here.
          const { main } = v.state.selection, waited = main.from === at.from && main.to === at.to
          step(v, { changes: r.changes, effects, ...(waited ? { selection: { anchor: r.cursor }, scrollIntoView: true } : {}), annotations: roomMade.of(true), userEvent: 'input' })
        },
      }
    },
    insertGallery() {
      const v = view.current
      if (!v) return
      const { from, to } = v.state.selection.main, r = emptyGallery(v.state.doc.toString(), { from, to })
      v.dispatch({ changes: r.changes, selection: { anchor: r.cursor }, annotations: roomMade.of(true), userEvent: 'input', scrollIntoView: true })
      v.focus()
    },
    editGallery(m, next) {
      const v = view.current
      if (!v) return
      const doc = v.state.doc.toString(), g = galleries(doc).find(g => g.head.from === m.range.from)
      if (!g) return
      if (typeof next === 'object') {
        const insert = rewriteGalleryHead(doc.slice(g.head.from, g.head.to), next)
        step(v, { changes: { ...g.head, insert }, selection: { anchor: g.head.from + insert.length }, userEvent: 'input' })
      } else if (next === 'delete') {
        const range = galleryRange(doc, g)
        step(v, { changes: range, selection: { anchor: range.from }, annotations: roomMade.of(true), userEvent: 'delete' })
      } else {
        const r = unwrapGallery(doc, g)
        if (r) step(v, { changes: r.changes, selection: { anchor: r.cursor }, annotations: roomMade.of(true), userEvent: 'delete' })
      }
      v.focus()
    },
    editImage(m, next) {
      const v = view.current
      if (!v) return
      const { from, to } = m.range, doc = v.state.doc.toString(), cur = to > from ? imageAt(doc, from) : null
      if (!cur || cur.id !== m.id) return
      const insert = rewriteImage(doc.slice(cur.range.from, cur.range.to), cur, next)
      step(v, { changes: { ...cur.range, insert }, selection: { anchor: from + insert.length }, userEvent: 'input' })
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
  }), [text])

  return <div ref={host} className="cm-host" />
})
