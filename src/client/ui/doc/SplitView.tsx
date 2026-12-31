import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { cx } from '../primitives'
import type { MarkdownEditorHandle } from './MarkdownEditor'

/** What takes clicks of its own in a body being read. */
export const CLICKABLE = '[data-myo-component], .view-embed, a, button, summary, input, select, textarea, label, audio, video'
/** Room kept around the block being written when the preview moves to show it. */
const MARGIN = 16
/** Of the way the preview moves, how much may go into closing a gap that is ahead of it. Below 1: it never turns back. */
const CLOSING = 0.6

type Side = 'left' | 'right'
/** A block of the source and where it is in the preview, from the top of what the pane scrolls. */
interface Block { from: number, to: number, top: number, bottom: number }

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const maxScroll = (el: Element) => el.scrollHeight - el.clientHeight

/** What scrolls around `el`: the centre or side peek, or null for the window. */
function scrollBox(el: Element): HTMLElement | null {
  let box = el.parentElement
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  return box && box !== document.body && box !== document.documentElement ? box : null
}

/**
 * The rendered blocks in source order (`data-myo-at`, shared/markdown.ts), each as small as it can be while they still
 * follow each other downwards: columns, tables' cells and the like count as one.
 */
function blocksOf(pane: HTMLElement): Block[] {
  const zero = pane.getBoundingClientRect().top - pane.scrollTop
  const kids = new Map<Element, Element[]>()
  for (const el of pane.querySelectorAll('[data-myo-at]')) {
    if (!el.getClientRects().length) continue
    const up = el.parentElement!.closest('[data-myo-at]')
    const parent = up && pane.contains(up) ? up : pane
    kids.set(parent, [...kids.get(parent) ?? [], el])
  }
  const read = (el: Element): Block => {
    const [from, to] = el.getAttribute('data-myo-at')!.split('-').map(Number), r = el.getBoundingClientRect()
    return { from, to, top: r.top - zero, bottom: r.bottom - zero }
  }
  const out: Block[] = []
  const visit = (parent: Element) => {
    for (const el of kids.get(parent) ?? []) {
      const inner = (kids.get(el) ?? []).map(read)
      if (inner.length && inner.every((b, i) => !i || b.top >= inner[i - 1].bottom - 1)) visit(el)
      else out.push(read(el))
    }
  }
  visit(pane)
  out.sort((a, b) => a.from - b.from)
  // Floats and negative margins: a map between the sides needs both to go down only.
  let y = 0
  for (const b of out) { b.top = Math.max(b.top, y); b.bottom = Math.max(b.bottom, b.top); y = b.bottom }
  return out
}

/** Straight lines between the knots; both lists go down only. */
function interpolate(y: number, from: number[], to: number[]) {
  let lo = 0, hi = from.length - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (from[mid] <= y) lo = mid; else hi = mid }
  const span = from[hi] - from[lo]
  return to[lo] + (span > 0 ? clamp((y - from[lo]) / span, 0, 1) : 0) * (to[hi] - to[lo])
}

export interface SplitHandle {
  /** The place in the source at the top of the panes, null at the very top. */
  place(): number | null
  /** Something changed in the editor. */
  onUpdate(u: ViewUpdate): void
  /** Scrolls to an element of the preview. */
  show(el: HTMLElement): void
}

/**
 * The editor and the preview side by side, filling what the page leaves under its bars; each scrolls by itself.
 *
 * One side leads, the one the person last touched (wheel, press, keys, writing), and only its scrolling moves the
 * other: scroll events of the side that follows are never answered, whoever caused them. Do not decide it by scroll
 * events or timers: the two then answer each other and shake.
 *
 * The sides are matched on one line across both, at the top of the panes when the leading side is at its start and at
 * the bottom when it is at its end, so both ends meet. A block on that line is on it on both sides.
 */
export function SplitView({ ref, bar, editor, md, start, left, right }: {
  ref: Ref<SplitHandle>
  /** The sticky toolbar above. */
  bar: RefObject<HTMLElement | null>
  editor: RefObject<MarkdownEditorHandle | null>
  /** The source `right` shows. */
  md: string
  /** The place in the source to open at. */
  start: number | null
  left: ReactNode
  right: ReactNode
}) {
  const area = useRef<HTMLDivElement>(null), L = useRef<HTMLDivElement>(null), R = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()
  const [sync] = useState(() => makeSync(() => ({ l: L.current!, r: R.current!, view: editor.current?.view() ?? null }), start))

  const dock = () => {
    const box = scrollBox(area.current!), b = bar.current!
    const top = box ? box.getBoundingClientRect().top : 0, view = box ? box.clientHeight : window.innerHeight
    const line = top + parseFloat(getComputedStyle(b).top) + b.offsetHeight
    return { box, view: top + view - line, /** How far the page is from having the panes right under the bar. */ off: area.current!.getBoundingClientRect().top - line }
  }

  useLayoutEffect(() => {
    const fit = () => setHeight(Math.max(240, Math.floor(dock().view)))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(bar.current!)
    const box = scrollBox(area.current!)
    if (box) ro.observe(box)
    window.addEventListener('resize', fit)
    return () => { ro.disconnect(); window.removeEventListener('resize', fit) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  // Opened from further down the page, which was longer then.
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (!height || opened.current) return
    opened.current = true
    const { box, off } = dock()
    if (start !== null || off < 0) (box ?? window).scrollBy({ top: off, behavior: 'instant' })
    sync.open()
  }, [height]) // eslint-disable-line react-hooks/exhaustive-deps -- once

  useEffect(() => {
    const l = L.current!, r = R.current!
    const offs: (() => void)[] = []
    const on = (el: HTMLElement, type: string, fn: (e: Event) => void, options: AddEventListenerOptions = { passive: true }) => {
      el.addEventListener(type, fn, options)
      offs.push(() => el.removeEventListener(type, fn, options))
    }
    for (const [side, el] of [['left', l], ['right', r]] as const) {
      // Until the panes are right under the bar the wheel brings them there; only then do they scroll.
      on(el, 'wheel', e => {
        const w = e as WheelEvent
        if (w.ctrlKey || !w.deltaY) return
        const { box, off } = dock(), dy = w.deltaY * (w.deltaMode === 1 ? 16 : w.deltaMode === 2 ? el.clientHeight : 1)
        if (Math.abs(off) >= 1 && off > 0 === dy > 0) {
          w.preventDefault()
          ;(box ?? window).scrollBy({ top: dy > 0 ? Math.min(dy, off) : Math.max(dy, off), behavior: 'instant' })
        } else sync.lead(side)
      }, { passive: false })
      on(el, 'pointerdown', () => sync.lead(side))
      on(el, 'scroll', () => sync.scrolled(side))
    }
    // Keys in the editor move its cursor, which leads by itself.
    on(r, 'keydown', () => sync.lead('right'))
    const ro = new ResizeObserver(sync.resized)
    for (const el of [l, r, ...r.children]) ro.observe(el)
    const mo = new MutationObserver(sync.resized)
    mo.observe(r, { childList: true, subtree: true })
    return () => { offs.forEach(f => f()); ro.disconnect(); mo.disconnect() }
  }, [sync]) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  // Effects of the children come first: the preview shows `md` by now.
  useEffect(() => { sync.rendered() }, [md, sync])

  useImperativeHandle(ref, () => ({
    place: sync.place,
    onUpdate: sync.updated,
    show: el => {
      const { box, off } = dock()
      if (Math.abs(off) >= 1) (box ?? window).scrollBy({ top: off, behavior: 'instant' })
      sync.lead('right')
      const r = R.current!
      r.scrollTo({ top: el.getBoundingClientRect().top - r.getBoundingClientRect().top + r.scrollTop - MARGIN, behavior: 'smooth' })
    },
  }), [sync]) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  const pane = 'relative min-w-0 overflow-y-auto scroll-thin pt-3 pb-16 [overflow-anchor:none]'
  return (
    <div ref={area} data-split className="grid grid-cols-2 grid-rows-[100%]" style={{ height: height ?? '70dvh' }}>
      <div ref={L} className={cx(pane, 'border-r border-line pr-8 pl-2 -ml-2 [&_.cm-content]:pb-0!')}>{left}</div>
      <div ref={R} className={cx(pane, 'pl-8 pr-2 [&_.prose-myo>:first-child]:mt-0! [&_.prose-myo>:last-child]:mb-0!')} data-scroll-pane
        onClick={e => {
          const el = e.target as Element
          // Portaled layers bubble here too; a selection being made is not a click.
          if (e.defaultPrevented || !R.current!.contains(el) || el.closest(CLICKABLE + ', [role=button]') || !getSelection()?.isCollapsed) return
          sync.goTo(el, e.clientY)
        }}>{right}</div>
    </div>
  )
}

function makeSync(panes: () => { l: HTMLElement, r: HTMLElement, view: EditorView | null }, start: number | null) {
  let lead: Side = 'left'
  /** Following the scrolling of the leading side, or the cursor. */
  let by: 'scroll' | 'cursor' = 'scroll'
  /**
   * How far the following side is from where it belongs. Taking the lead does not move the other side, nor does
   * measuring lines the editor had only guessed the height of: the difference stays, and closes while scrolling.
   */
  let gap = 0, last = 0, lastScroll = 0, jumped = false
  /**
   * A block of the preview kept where it is when the preview changes: the cursor's, or the first in sight while the
   * preview leads. Diagrams are drawn anew after every change, so for a moment there may be too little to scroll:
   * `held` is where that left the preview, which is no scrolling to go by.
   */
  let pin: { from: number, at: number } | null = null, held = -1
  /** Where to be until the person does something; heights are still settling. */
  let opening: number | null | undefined = start
  /** The preview does not show the editor's text yet. */
  let stale = false
  let blocks: Block[] | null = null, knots: { l: number[], r: number[] } | null = null
  let frame = 0

  const getBlocks = () => blocks ??= blocksOf(panes().r)
  /** From the top of what the left pane scrolls to the top of the editor's text. */
  const textTop = (view: EditorView) => { const { l } = panes(); return view.documentTop - l.getBoundingClientRect().top + l.scrollTop }
  const lineAt = (view: EditorView, pos: number) => view.lineBlockAt(clamp(pos, 0, view.state.doc.length))
  const getKnots = (view: EditorView) => {
    if (knots) return knots
    const { l, r } = panes(), zero = textTop(view), ls = [0], rs = [0]
    for (const b of getBlocks()) {
      const top = Math.max(zero + lineAt(view, b.from).top, ls.at(-1)!)
      ls.push(top, Math.max(zero + lineAt(view, b.to).bottom, top))
      rs.push(b.top, b.bottom)
    }
    ls.push(Math.max(l.scrollHeight, ls.at(-1)!)); rs.push(Math.max(r.scrollHeight, rs.at(-1)!))
    return knots = { l: ls, r: rs }
  }
  const sides = () => { const { l, r } = panes(); return lead === 'left' ? { a: l, b: r } : { a: r, b: l } }
  /** Where the following side belongs. */
  const ideal = (view: EditorView) => {
    const { a, b } = sides(), k = getKnots(view), max = maxScroll(a)
    const line = max > 0 ? a.clientHeight * clamp(a.scrollTop / max, 0, 1) : 0
    const y = a.scrollTop + line
    return clamp((lead === 'left' ? interpolate(y, k.l, k.r) : interpolate(y, k.r, k.l)) - line, 0, Math.max(0, maxScroll(b)))
  }
  const put = (el: HTMLElement, top: number) => { const t = clamp(top, 0, Math.max(0, maxScroll(el))); if (Math.abs(el.scrollTop - t) >= 0.5) el.scrollTop = t }

  const follow = () => {
    const { view } = panes()
    if (!view) return
    const { a, b } = sides(), to = ideal(view), moved = to - last, down = a.scrollTop > lastScroll
    if (gap) {
      // Ahead of where it belongs it slows down, behind it catches up; at the end there is nothing left to close.
      const ahead = gap > 0 === down
      gap = Math.sign(gap) * Math.max(0, Math.abs(gap) - Math.abs(moved) * (ahead ? CLOSING : 1))
      if (!ahead) gap = Math.sign(gap) * Math.min(Math.abs(gap), 2 * (down ? maxScroll(a) - a.scrollTop : a.scrollTop))
    }
    jumped = Math.abs(a.scrollTop - lastScroll) > a.clientHeight / 2
    last = to; lastScroll = a.scrollTop
    put(b, to + gap)
  }

  const pinned = () => pin && getBlocks().find(b => b.from === pin!.from)
  /** Shows the block the cursor is in, beside it; nothing moves while it can be seen. */
  const reveal = () => {
    const { l, r, view } = panes()
    if (!view) return
    const pos = view.state.selection.main.head, all = getBlocks()
    const block = all.findLast(b => b.from <= pos)
    if (!block) { pin = null; return }
    const caret = view.coordsAtPos(pos), y = caret ? caret.top - l.getBoundingClientRect().top + l.scrollTop : textTop(view) + lineAt(view, pos).top
    const k = getKnots(view), at = interpolate(y, k.l, k.r)
    const inside = pos <= block.to
    // Too tall to fit, or a new line below the last block: the matching spot instead.
    const whole = inside && block.bottom - block.top <= r.clientHeight - 2 * MARGIN
    const top = whole ? block.top - MARGIN : at - 4 * MARGIN, bottom = whole ? block.bottom + MARGIN : at + 4 * MARGIN
    if (top < r.scrollTop || bottom > r.scrollTop + r.clientHeight) put(r, clamp(at - (y - l.scrollTop), bottom - r.clientHeight, top))
    pin = { from: block.from, at: block.top - r.scrollTop }
  }

  const goToStart = (view: EditorView) => {
    put(panes().l, opening ? textTop(view) + lineAt(view, opening).top : 0)
    last = ideal(view); lastScroll = panes().l.scrollTop; gap = 0
    put(panes().r, last)
  }

  /** After the preview changed: from where the leading side is. */
  const again = () => {
    const { r, view } = panes()
    if (!view) return
    blocks = knots = null
    if (stale) return
    if (opening !== undefined) return goToStart(view)
    if (by === 'cursor') {
      const b = pinned()
      if (b && pin) put(r, b.top - pin.at)
      return reveal()
    }
    const b = lead === 'right' && pinned()
    if (b && pin) { put(r, b.top - pin.at); held = lastScroll = r.scrollTop }
    last = ideal(view)
    put(sides().b, last + gap)
  }
  const pinTop = () => {
    const { r } = panes(), b = getBlocks().find(b => b.bottom > r.scrollTop)
    pin = b ? { from: b.from, at: b.top - r.scrollTop } : null
  }

  return {
    open: again,
    place: () => {
      const { l, view } = panes()
      return view && l.scrollTop > 0 ? view.lineBlockAtHeight(l.scrollTop - textTop(view)).from : null
    },
    lead(side: Side) {
      const { view } = panes()
      opening = undefined
      if (!view || (side === lead && by === 'scroll')) return
      lead = side; by = 'scroll'; pin = null; knots = null
      const { a, b } = sides()
      last = ideal(view); lastScroll = a.scrollTop
      gap = b.scrollTop - last
      if (side === 'right') pinTop()
    },
    scrolled(side: Side) {
      if (side !== lead || opening !== undefined) return
      if (by === 'cursor') return reveal()
      if (side === 'right') {
        if (Math.abs(panes().r.scrollTop - held) < 0.5) return
        held = -1
        pinTop()
      }
      follow()
    },
    resized: () => again(),
    rendered() { stale = false; again() },
    updated(u: ViewUpdate) {
      if (u.docChanged) {
        stale = true
        // To the left: what is typed at its very start belongs to it.
        if (pin) pin.from = u.changes.mapPos(pin.from, -1)
        if (opening) opening = u.changes.mapPos(opening, -1)
      }
      if (u.geometryChanged) knots = null
      if (u.selectionSet) {
        lead = 'left'; by = 'cursor'; opening = undefined
      } else if (!u.geometryChanged || by === 'cursor') return
      // The editor may not be measured from within its own update.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const { view } = panes()
        if (!view) return
        knots = null
        if (by === 'cursor') { if (!stale) reveal(); return }
        if (stale) return
        if (opening !== undefined) return goToStart(view)
        // After a long jump the editor only now knows where it landed.
        if (jumped) { last = ideal(view); put(sides().b, last + gap); return }
        last = ideal(view); gap = sides().b.scrollTop - last
      })
    },
    goTo(el: Element, y: number) {
      const { l, r, view } = panes()
      if (!view) return
      const hit = el.closest('[data-myo-at]')
      if (!hit || !r.contains(hit)) return
      const [from, to] = hit.getAttribute('data-myo-at')!.split('-').map(Number), box = hit.getBoundingClientRect()
      const end = clamp(to, 0, view.state.doc.length)
      let line = view.state.doc.lineAt(Math.min(from, end))
      const lines = view.state.doc.lineAt(end).number - line.number
      // Of a block of several lines, the one as far down it.
      if (lines > 0) line = view.state.doc.line(line.number + clamp(Math.floor((y - box.top) / box.height * (lines + 1)), 0, lines))
      view.dispatch({ selection: { anchor: Math.max(line.from, from) } })
      view.focus()
      const place = () => put(l, textTop(view) + view.lineBlockAt(line.from).top - clamp(y - l.getBoundingClientRect().top - MARGIN, 0, l.clientHeight * 0.8))
      place()
      requestAnimationFrame(place)
    },
  }
}
