import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { cx } from '../primitives'
import type { MarkdownEditorHandle } from './MarkdownEditor'

/** What takes clicks of its own in a body being read. */
export const CLICKABLE = '[data-myo-component], .view-embed, a, button, summary, input, select, textarea, label, audio, video'
/** Room kept above what is scrolled to. */
const MARGIN = 16
/** The line across the panes that tells which block the two sides are at, from their top: where people look. */
const LINE = 0.4
/** Blocks whose two sides differ by no more than this go at once; past it the shorter side waits for the longer. */
const SMALL = 48
/** The preview's way to the block the cursor went to. */
const MOVE_MS = 120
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
function blocksOf(pane: HTMLElement): { flow: Block[], /** Every block that is visible, outer ones before what is in them. */ all: Block[] } {
  const zero = pane.getBoundingClientRect().top - pane.scrollTop
  const kids = new Map<Element, Element[]>(), all: Block[] = []
  const read = (el: Element): Block => {
    const [from, to] = el.getAttribute('data-myo-at')!.split('-').map(Number), r = el.getBoundingClientRect()
    return { from, to, top: r.top - zero, bottom: r.bottom - zero }
  }
  for (const el of pane.querySelectorAll('[data-myo-at]')) {
    if (!el.getClientRects().length) continue
    all.push(read(el))
    const up = el.parentElement!.closest('[data-myo-at]')
    const parent = up && pane.contains(up) ? up : pane
    kids.set(parent, [...kids.get(parent) ?? [], el])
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
  return { flow: out, all }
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
 * Of a block the shorter side waits for the longer: while it is within the longer one's top and bottom on the screen,
 * either side scrolls alone; when its top would pass the other's top, or its end the other's end, they go together.
 * That is one rule for both (`allowed`), with no side in charge: whichever moved, the other is put into the range left
 * to it, and is not touched if it is there already, so the scroll event this causes finds nothing to do.
 *
 * Going to another block with the cursor brings that block beside it; writing leaves the preview where it is.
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
        } else if (sync.wheel(side, dy)) w.preventDefault()
      }, { passive: false })
      on(el, 'pointerdown', e => sync.press(true, e.target === el))
      on(el, 'scroll', () => sync.scrolled(side))
    }
    for (const type of ['pointerup', 'pointercancel', 'blur']) {
      const release = () => sync.press(false)
      window.addEventListener(type, release)
      offs.push(() => window.removeEventListener(type, release))
    }
    const ro = new ResizeObserver(sync.resized)
    for (const el of [l, r, ...r.children]) ro.observe(el)
    const mo = new MutationObserver(sync.resized)
    mo.observe(r, { childList: true, subtree: true })
    return () => { sync.stop(); offs.forEach(f => f()); ro.disconnect(); mo.disconnect() }
  }, [sync]) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  // Effects of the children come first: the preview shows `md` by now.
  useEffect(() => { sync.rendered() }, [md, sync])

  useImperativeHandle(ref, () => ({
    place: sync.place,
    onUpdate: sync.updated,
    show: el => {
      const { box, off } = dock()
      if (Math.abs(off) >= 1) (box ?? window).scrollBy({ top: off, behavior: 'instant' })
      sync.halt()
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

const still = matchMedia('(prefers-reduced-motion: reduce)')

/** A block on both sides, from where it starts to where the next one does. */
interface Piece { from: number, left: number, right: number, hl: number, hr: number }
const other = (side: Side): Side => side === 'left' ? 'right' : 'left'
const high = (p: Piece, side: Side) => side === 'left' ? p.hl : p.hr

/** Where the other side may be in a block, from its top, while `side` is `at` from the top of its own. */
function allowed(p: Piece, side: Side, at: number): [number, number] {
  const a = high(p, side), b = high(p, other(side))
  if (Math.abs(a - b) <= SMALL) { const t = a ? at / a * b : 0; return [t, t] }
  return a > b ? [Math.max(0, at - (a - b)), Math.min(b, at)] : [at, at + b - a]
}

function makeSync(panes: () => { l: HTMLElement, r: HTMLElement, view: EditorView | null }, start: number | null) {
  let blocks: ReturnType<typeof blocksOf> | null = null, pieces: Piece[] | null = null
  /** Where the two sides were left; a scroll event that finds them there is the answer to our own. */
  const at = { left: 0, right: 0 }
  /** What the person did last. Only the wheel may be held back when it is the longer side's turn. */
  let by: 'wheel' | 'cursor' | 'else' = 'else', touched: Side = 'left'
  /** How far a side is out of its range after going to the cursor's block; closes while scrolling. */
  let gap = 0, gapOf: Side = 'right'
  /** Blocks kept where they are when heights change: at the top of either side, and the cursor's in the preview. */
  let seen: { from: number, left: number, right: number } | null = null, pin: { from: number, at: number } | null = null
  let went = false, pressed = false, quiet = false, stale = false
  let opening: number | null | undefined = start
  let frame = 0, moving = 0

  const pane = (side: Side) => side === 'left' ? panes().l : panes().r
  const getBlocks = () => blocks ??= blocksOf(panes().r)
  const textTop = (view: EditorView) => { const { l } = panes(); return view.documentTop - l.getBoundingClientRect().top + l.scrollTop }
  const lineAt = (view: EditorView, pos: number) => view.lineBlockAt(clamp(pos, 0, view.state.doc.length))
  /**
   * In what each side is scrolled by. The first piece starts with both at their start and the last ends with both at
   * their end, so they get there together by the same rule; blocks that never reach the line are part of those two.
   */
  const getPieces = (view: EditorView) => {
    if (pieces) return pieces
    const { l, r } = panes(), zero = textTop(view), line = l.clientHeight * LINE, endL = Math.max(0, maxScroll(l)), endR = Math.max(0, maxScroll(r))
    const starts = [{ from: -1, left: 0, right: 0 }]
    for (const b of getBlocks().flow) {
      const left = zero + lineAt(view, b.from).top - line, right = b.top - line, last = starts.at(-1)!
      if (left >= last.left && right >= last.right && left <= endL && right <= endR) starts.push({ from: b.from, left, right })
    }
    starts.push({ from: Infinity, left: endL, right: endR })
    return pieces = starts.slice(0, -1).map((s, i) => ({ ...s, hl: starts[i + 1].left - s.left, hr: starts[i + 1].right - s.right }))
  }
  /** Where `side` may be, given where the other one is. */
  const range = (all: Piece[], side: Side, top: number): [number, number] => {
    const o = other(side), first = all.find(p => p[o] + high(p, o) >= top - 0.01) ?? all.at(-1)!, last = all.findLast(p => p[o] <= top + 0.01) ?? all[0]
    const lo = allowed(first, o, clamp(top - first[o], 0, high(first, o)))[0] + first[side]
    const hi = allowed(last, o, clamp(top - last[o], 0, high(last, o)))[1] + last[side]
    return [Math.min(lo, hi), Math.max(lo, hi)]
  }
  /** `side` moves by `by`: what both come to. At the end of a block it waits until the other side is there too. */
  const walk = (all: Piece[], side: Side, a: number, b: number, by: number) => {
    const o = other(side), down = by > 0
    let left = Math.abs(by), alone = 0
    let i = down ? all.findLastIndex(p => p[side] <= a + 0.5 && p[o] <= b + 0.5) : all.findIndex(p => p[side] + high(p, side) >= a - 0.5 && p[o] + high(p, o) >= b - 0.5)
    if (i < 0) i = down ? 0 : all.length - 1
    for (; left > 0 && all[i]; i += down ? 1 : -1) {
      const p = all[i], endA = p[side] + (down ? high(p, side) : 0), endB = p[o] + (down ? high(p, o) : 0)
      const step = Math.min(left, Math.max(0, down ? endA - a : a - endA))
      a += down ? step : -step; left -= step
      const [lo, hi] = allowed(p, side, clamp(a - p[side], 0, high(p, side)))
      b = clamp(b, p[o] + lo, p[o] + hi)
      const rest = Math.min(left, Math.max(0, down ? endB - b : b - endB))
      b += down ? rest : -rest; left -= rest; alone += rest
    }
    return { a, b, alone }
  }
  const put = (side: Side, top: number) => {
    const el = pane(side), t = clamp(top, 0, Math.max(0, maxScroll(el)))
    if (Math.abs(el.scrollTop - t) >= 1) el.scrollTop = t
    at[side] = Math.abs(el.scrollTop - t) < 1 ? t : el.scrollTop
  }
  const see = (all: Piece[]) => {
    const p = all.findLast(p => p.left <= at.left + 0.5 && p.right <= at.right + 0.5) ?? all[0]
    seen = { from: p.from, left: at.left - p.left, right: at.right - p.right }
  }
  const nearest = (all: Piece[], side: Side) => { const [lo, hi] = range(all, side, at[other(side)]); return clamp(at[side], lo, hi) }
  const measureGap = (all: Piece[], side: Side) => { gapOf = side; gap = at[side] - nearest(all, side); if (Math.abs(gap) < 1) gap = 0 }

  /** `side` was scrolled, or is to be, by `dy` from where it was. */
  const move = (view: EditorView, side: Side, dy: number) => {
    const all = getPieces(view), o = other(side)
    if (gap && gapOf === side) measureGap(all, o)
    const was = at[o] - gap, next = walk(all, side, at[side], was, dy)
    if (gap) {
      // Ahead it waits, behind it hurries, until it is right again.
      const down = dy > 0, ahead = gap > 0 === down
      let rest = Math.max(0, Math.abs(gap) - (ahead ? Math.abs(next.b - was) : Math.abs(dy)))
      if (!ahead) rest = Math.min(rest, 2 * (down ? maxScroll(pane(side)) - next.a : next.a))
      gap = Math.sign(gap) * rest
    }
    touched = side
    put(side, next.a); put(o, next.b + gap)
    see(all)
  }

  const spot = (view: EditorView) => {
    const { l, r } = panes(), pos = view.state.selection.main.head, { all } = getBlocks()
    const zero = textTop(view), caret = view.coordsAtPos(pos), own = lineAt(view, pos)
    const y = caret ? (caret.top + caret.bottom) / 2 - l.getBoundingClientRect().top + l.scrollTop : zero + (own.top + own.bottom) / 2
    const inside = all.findLast(b => b.from <= pos && pos <= b.to), block = inside ?? all.findLast(b => b.to < pos)
    if (!block) return null
    const top = zero + lineAt(view, block.from).top, bottom = zero + lineAt(view, block.to).bottom
    return { block, y, at: Math.min(r.scrollHeight, block.top + (inside ? clamp((y - top) / Math.max(1, bottom - top), 0, 1) : 1) * (block.bottom - block.top)) }
  }
  const keep = (block: Block) => { pin = { from: block.from, at: block.top - panes().r.scrollTop } }
  /** The preview alone, to `top`. */
  const preview = (view: EditorView, top: number) => {
    at.left = panes().l.scrollTop
    put('right', top)
    const all = getPieces(view)
    measureGap(all, 'right'); see(all)
  }
  /** Keeps what is being written in sight, with as little movement as that takes. */
  const reveal = () => {
    const { r, view } = panes()
    if (!view || pressed || quiet || moving) return
    const s = spot(view)
    if (!s) { pin = null; return }
    preview(view, clamp(r.scrollTop, s.at + 2 * MARGIN - r.clientHeight, s.at - 2 * MARGIN))
    keep(s.block)
  }
  const halt = () => { cancelAnimationFrame(moving); moving = 0 }
  /** Brings the block the cursor went to beside it. */
  const align = () => {
    const { r, view } = panes()
    if (!view || pressed || stale || !went) return
    went = false
    const s = spot(view)
    // Within the block it was in, or on the empty line after it.
    if (!s || pin?.from === s.block.from) return reveal()
    halt()
    const target = () => { const s = spot(view); return s ? s.at - (s.y - panes().l.scrollTop) : r.scrollTop }
    if (still.matches) { preview(view, target()); return keep(s.block) }
    const from = r.scrollTop
    let began = 0
    const step = (now: number) => {
      began ||= now
      const t = Math.min(1, (now - began) / MOVE_MS)
      // Measured on the way: the editor may still be scrolling to the cursor.
      preview(view, from + (clamp(target(), 0, Math.max(0, maxScroll(r))) - from) * (1 - (1 - t) ** 3))
      if (t < 1) { moving = requestAnimationFrame(step); return }
      moving = 0
      const end = spot(view)
      if (end) keep(end.block)
    }
    moving = requestAnimationFrame(step)
  }

  /** Heights changed: what was in sight stays, and then the two are matched again. */
  const measure = () => {
    const { l, r, view } = panes()
    if (!view || stale) return
    pieces = null
    const all = getPieces(view)
    if (opening !== undefined) {
      put('left', opening ? textTop(view) + lineAt(view, opening).top : 0)
      gap = 0
      put('right', nearest(all, 'right'))
      return see(all)
    }
    if (by === 'cursor') {
      at.left = l.scrollTop
      if (moving) return
      const b = pin && getBlocks().all.findLast(b => b.from === pin!.from)
      preview(view, b && pin ? b.top - pin.at : r.scrollTop)
      return went ? align() : reveal()
    }
    const p = seen && all.findLast(p => p.from <= seen!.from)
    if (p && seen) { put('left', p.left + Math.min(seen.left, p.hl)); put('right', p.right + Math.min(seen.right, p.hr)) }
    const o = other(touched)
    if (gap && gapOf === o) return
    put(o, nearest(all, o))
  }
  const again = () => { blocks = null; measure() }

  return {
    halt,
    stop() { halt(); cancelAnimationFrame(frame) },
    open: again,
    place: () => {
      const { l, view } = panes()
      return view && l.scrollTop > 0 ? view.lineBlockAtHeight(l.scrollTop - textTop(view)).from : null
    },
    /** True if it scrolled in the browser's place: past the end of a shorter block the longer one goes first. */
    wheel(side: Side, dy: number) {
      const { view } = panes()
      halt()
      opening = undefined; by = 'wheel'; went = quiet = false; pin = null
      if (!view) return false
      if (gap && gapOf === side) measureGap(getPieces(view), other(side))
      const o = other(side), next = walk(getPieces(view), side, at[side], at[o] - (gapOf === o ? gap : 0), dy)
      if (next.alone < 0.5) return false
      move(view, side, dy)
      return true
    },
    /** `bar`: on the pane itself, which is its scrollbar. */
    press(on: boolean, bar = false) {
      if (pressed === on) return
      pressed = on
      if (on) { halt(); opening = undefined; if (bar || by === 'wheel') by = 'else' } else if (by === 'cursor') align()
    },
    scrolled(side: Side) {
      const { view } = panes(), top = pane(side).scrollTop, dy = top - at[side]
      if (!view || opening !== undefined || Math.abs(dy) < 1) return
      if (by === 'cursor' && side === 'left') { at.left = top; return reveal() }
      if (!pieces && side === 'left' && seen) {
        // The editor put its own place right after measuring lines above it.
        const all = getPieces(view), p = all.findLast(p => p.from <= seen!.from) ?? all[0]
        if (Math.abs(p.left + seen.left - top) < 2) { at.left = top; return }
      }
      if (by === 'wheel') return move(view, side, dy)
      // Dragged, or sent somewhere: that side is right, and the other goes where it may be.
      at[side] = top; touched = side; gap = 0
      const all = getPieces(view)
      put(other(side), nearest(all, other(side)))
      see(all)
    },
    resized: () => again(),
    rendered() { stale = false; again() },
    updated(u: ViewUpdate) {
      if (u.docChanged) {
        stale = true
        // To the left: what is typed at its very start belongs to it.
        if (pin) pin.from = u.changes.mapPos(pin.from, -1)
        if (opening) opening = u.changes.mapPos(opening, -1)
        if (seen && seen.from > 0) seen.from = u.changes.mapPos(seen.from, -1)
      }
      if (u.geometryChanged) pieces = null
      if (u.selectionSet) {
        by = 'cursor'; opening = undefined; quiet = false
        if (!u.docChanged) went = true
      } else if (!u.geometryChanged) return
      // The editor may not be measured from within its own update.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    },
    goTo(el: Element, y: number) {
      const { l, r, view } = panes()
      if (!view) return
      const hit = el.closest('[data-myo-at]')
      if (!hit || !r.contains(hit)) return
      const [from, to] = hit.getAttribute('data-myo-at')!.split('-').map(Number), box = hit.getBoundingClientRect()
      const end = clamp(to, 0, view.state.doc.length), down = clamp((y - box.top) / box.height, 0, 1)
      let line = view.state.doc.lineAt(Math.min(from, end))
      const lines = view.state.doc.lineAt(end).number - line.number
      // Of a block of several lines, the one as far down it.
      if (lines > 0) line = view.state.doc.line(line.number + Math.min(lines, Math.floor(down * (lines + 1))))
      view.dispatch({ selection: { anchor: Math.max(line.from, from) } })
      went = false; quiet = true
      pin = { from, at: box.top - r.getBoundingClientRect().top }
      view.focus()
      // The source of what was pressed comes beside it, with the cursor in sight.
      const place = () => {
        const zero = textTop(view), top = zero + lineAt(view, from).top, bottom = zero + lineAt(view, end).bottom
        put('left', Math.min(top + down * (bottom - top) - (y - l.getBoundingClientRect().top), zero + view.lineBlockAt(line.from).top - MARGIN))
        preview(view, r.scrollTop)
      }
      place()
      requestAnimationFrame(place)
    },
  }
}
