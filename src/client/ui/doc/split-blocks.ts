import type { ChangeDesc, Text } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import type { Look } from './SplitDebug'

/** What the ways to scroll the split view (SplitView) have in common: pairing the source's blocks with the preview's. */

/** What was written that the preview does not show yet. With embedded pages it is some edits behind. */
export function makeLag() {
  let edits: { before: Text, by: ChangeDesc }[] = []
  return {
    edited(u: ViewUpdate) { edits.push({ before: u.startState.doc, by: u.changes.desc }) },
    /** The preview shows `md` now. */
    shown(md: string, view: EditorView | null) {
      const is = (doc: Text) => doc.length === md.length && doc.toString() === md
      const i = !view || is(view.state.doc) ? -1 : edits.findLastIndex(e => is(e.before))
      edits = i < 0 ? [] : edits.slice(i)
    },
    /** From where it is in what the preview shows to where that is in the source by now. */
    follow(b: { from: number, to: number }) { for (const { by } of edits) follow(b, by) },
  }
}
export function follow(b: { from: number, to: number }, by: ChangeDesc) {
  b.from = by.mapPos(Math.min(b.from, by.length), 1)
  b.to = by.mapPos(Math.min(b.to, by.length), -1)
}

/** How far from the top, and from the bottom, what waits for the other side does so, in lines of the text. */
const EDGE = 2.3
/** Blocks whose two sides differ by no more than this count as equally high; what is left over is made up for with the next that do not. */
export const EVEN = 8

export interface Panes { l: HTMLElement, r: HTMLElement, view: EditorView | null }

/** One way for the two sides to go together, from when it is chosen until another is. */
export interface Driver {
  /** Starts at a place, or where the panes are. */
  open(at: Place | null): void
  stop(): void
  /** What is being read, null at the very top. */
  spot(): Place | null
  /** Scrolls to an element of the preview. */
  show(el: HTMLElement): void
  /** What was pressed in the preview: its source is to come beside it, with the cursor in it. */
  goTo(el: Element, y: number): void
  /** The preview shows this now. */
  rendered(md: string): void
  resized(): void
  updated(u: ViewUpdate): void
  /** The person scrolls a pane; `wheel` instead of the browser, where there is one. */
  scrolled?(side: 'left' | 'right'): void
  wheel?(side: 'left' | 'right', dy: number): void
  look?: () => Look | null
}

/** A block of the source and where it is in the preview, from the top of what the pane scrolls. */
export interface Block {
  from: number
  to: number
  top: number
  bottom: number
  el: HTMLElement
  /** Only what is above the blocks in it, which follow. */
  head?: boolean
}

/** Somewhere in the source, and how far below the top of a pane it is shown. */
export interface Place { from: number, y: number }

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const maxScroll = (el: Element) => el.scrollHeight - el.clientHeight

/** What scrolls around `el`: the centre or side peek, or null for the window. */
export function scrollBox(el: Element): HTMLElement | null {
  let box = el.parentElement
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  return box && box !== document.body && box !== document.documentElement ? box : null
}

/** Down to where, in the window, `bar` covers what scrolls under it once it is stuck. */
export function stuckTo(bar: HTMLElement) {
  return (scrollBox(bar)?.getBoundingClientRect().top ?? 0) + parseFloat(getComputedStyle(bar).top) + bar.offsetHeight
}

/** What a block's place is marked on, or the box around it: of plain code it is the `code` in the `pre`. */
export const boxOf = (el: Element) => el.parentElement!.tagName === 'PRE' ? el.parentElement! : el
export const placeOf = (el: Element) => el.getAttribute('data-myo-at')!.split('-').map(Number)

/** The rendered blocks (`data-myo-at`, shared/markdown.ts) by what they are in, in the order they are shown. */
export function nested(pane: HTMLElement) {
  const kids = new Map<Element, Element[]>()
  for (const el of pane.querySelectorAll('[data-myo-at]')) {
    if (!el.getClientRects().length) continue
    const up = el.parentElement!.closest('[data-myo-at]'), parent = up && pane.contains(up) ? up : pane
    kids.set(parent, [...kids.get(parent) ?? [], el])
  }
  return kids
}

/** As many blank lines above each block as its source has (styles.css), for both sides to be equally high. */
export function space(pane: HTMLElement, md: string) {
  for (const els of nested(pane).values()) els.forEach((el, i) => {
    const before = els[i - 1] && placeOf(els[i - 1])[1], from = placeOf(el)[0]
    // Out of order: in columns, or from a template.
    const n = before === undefined ? 0 : before > from ? 1 : md.slice(before, from).split('\n').slice(1, -1).filter(l => !/[^\s>]/.test(l)).length
      // A table's rows are a line each and its header one and a half: half a line is left of the one between them.
      + (els[i - 1]?.matches('table, .table-wrap') ? 0.5 : 0)
    const box = boxOf(el) as HTMLElement
    if (box.style.getPropertyValue('--blank') !== String(n)) box.style.setProperty('--blank', String(n))
  })
}

/**
 * The blocks in source order, each as small as it can be while they still follow each other downwards. Tabs, columns
 * and the like count as one, to be seen whole while they wait, unless they are higher than `tall`.
 */
export function blocksOf(pane: HTMLElement, tall: number): Block[] {
  const zero = pane.getBoundingClientRect().top - pane.scrollTop, kids = nested(pane)
  const read = (el: Element): Block => {
    const [from, to] = placeOf(el), r = boxOf(el).getBoundingClientRect()
    return { from, to, top: r.top - zero, bottom: r.bottom - zero, el: boxOf(el) as HTMLElement }
  }
  const out: Block[] = []
  const visit = (parent: Element) => {
    for (const el of kids.get(parent) ?? []) {
      const own = read(el), inner = (kids.get(el) ?? []).map(read)
      if (inner.length && (own.bottom - own.top > tall || el.matches('ul, ol, li, blockquote')) && inner.every((b, i) => !i || b.top >= inner[i - 1].bottom - 1)) {
        out.push({ ...own, bottom: inner[0].top, head: true })
        visit(el)
      } else out.push(own)
    }
  }
  visit(pane)
  out.sort((a, b) => a.from - b.from)
  // Floats and negative margins: a map between the sides needs both to go down only.
  let y = 0
  for (const b of out) { b.top = Math.max(b.top, y); b.bottom = Math.max(b.bottom, b.top); y = b.bottom }
  return out
}

/** Whether something in the pane scrolls by itself that way under the pointer. */
export function scrollsInside(target: Element, pane: Element, dy: number) {
  for (let el: Element | null = target; el && el !== pane; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY) && (dy < 0 ? el.scrollTop > 0 : el.scrollTop < maxScroll(el) - 1)) return true
  return false
}

export const edgeOf = ({ l, view }: Panes) => EDGE * parseFloat(getComputedStyle(view?.contentDOM ?? l).lineHeight)
export const lineAt = (view: EditorView, pos: number) => view.lineBlockAt(clamp(pos, 0, view.state.doc.length))

/** The place in the source that was pressed in the preview: of a block of several lines, the one as far down it. */
export function sourceOf({ r, view }: Panes, el: Element, y: number) {
  const hit = el.closest('[data-myo-at]')
  if (!view || !hit || !r.contains(hit)) return null
  const [from, to] = placeOf(hit), box = boxOf(hit).getBoundingClientRect(), { doc } = view.state
  const end = clamp(to, 0, doc.length), down = clamp((y - box.top) / box.height, 0, 1)
  let row = doc.lineAt(Math.min(from, end))
  const rows = doc.lineAt(end).number - row.number
  if (rows > 0) row = doc.line(row.number + Math.min(rows, Math.floor(down * (rows + 1))))
  return { from, end, down, row }
}

/** From the top of what the left pane scrolls to the top of the editor's text. */
export const textTop = ({ l, view }: Panes) => view!.documentTop - l.getBoundingClientRect().top + l.scrollTop
/** What is being read in panes that scroll by themselves. */
export function spotOf(p: Panes): Place | null {
  if (!p.view || p.l.scrollTop <= 0) return null
  const zero = textTop(p), at = p.view.lineBlockAtHeight(p.l.scrollTop + edgeOf(p) - zero)
  return { from: at.from, y: zero + at.top - p.l.scrollTop }
}
