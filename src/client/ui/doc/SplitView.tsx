import { lazy, Suspense, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react'
import type { ChangeDesc } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { cx } from '../primitives'
import type { MarkdownEditorHandle } from './MarkdownEditor'
import type { Look } from './SplitDebug'
import { other, SIDES, START, walk, type Side, type State, type Uneven, type World } from './split-walk'

/** Draws what the two sides go by, for `?debug=split` on the dev server; a build has nothing of it. */
const Debug = import.meta.env.DEV && new URLSearchParams(location.search).get('debug') === 'split' ? lazy(() => import('./SplitDebug')) : null

/** What takes clicks of its own in a body being read. */
export const CLICKABLE = '[data-myo-component], .view-embed, a, button, summary, input, select, textarea, label, audio, video'
/** How far from the top, and from the bottom, what waits for the other side does so, in lines of the text. */
const EDGE = 2.3
/** Blocks whose two sides differ by no more than this do not wait; what is left over goes into the next wait. */
const EVEN = 8
/** A wheel that turns by notches goes at least this far at a time, a trackpad starts with less. */
const NOTCH = 40
/** How fast both panes make up a notch: the time after which about a third is left. */
const EASE_MS = 35
/** Without the wheel for this long, the next turn is another one. */
const TURN_MS = 200
/** A block of the source and where it is in the preview, from the top of what the pane scrolls. */
interface Block { from: number, to: number, top: number, bottom: number }

/** Somewhere in the source, and how far below the top of a pane it is shown. */
interface Place { from: number, y: number }

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const maxScroll = (el: Element) => el.scrollHeight - el.clientHeight

/** What scrolls around `el`: the centre or side peek, or null for the window. */
function scrollBox(el: Element): HTMLElement | null {
  let box = el.parentElement
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  return box && box !== document.body && box !== document.documentElement ? box : null
}

/** What a block's place is marked on, or the box around it: of plain code it is the `code` in the `pre`. */
const boxOf = (el: Element) => el.parentElement!.tagName === 'PRE' ? el.parentElement! : el
const placeOf = (el: Element) => el.getAttribute('data-myo-at')!.split('-').map(Number)

/** The rendered blocks (`data-myo-at`, shared/markdown.ts) by what they are in, in the order they are shown. */
function nested(pane: HTMLElement) {
  const kids = new Map<Element, Element[]>()
  for (const el of pane.querySelectorAll('[data-myo-at]')) {
    if (!el.getClientRects().length) continue
    const up = el.parentElement!.closest('[data-myo-at]'), parent = up && pane.contains(up) ? up : pane
    kids.set(parent, [...kids.get(parent) ?? [], el])
  }
  return kids
}

/** As many blank lines above each block as its source has (styles.css), for both sides to be equally high. */
function space(pane: HTMLElement, md: string) {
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
function blocksOf(pane: HTMLElement, tall: number): Block[] {
  const zero = pane.getBoundingClientRect().top - pane.scrollTop, kids = nested(pane)
  const read = (el: Element): Block => {
    const [from, to] = placeOf(el), r = boxOf(el).getBoundingClientRect()
    return { from, to, top: r.top - zero, bottom: r.bottom - zero }
  }
  const out: Block[] = []
  const visit = (parent: Element) => {
    for (const el of kids.get(parent) ?? []) {
      const own = read(el), inner = (kids.get(el) ?? []).map(read)
      if (inner.length && (own.bottom - own.top > tall || el.matches('ul, ol, li, blockquote')) && inner.every((b, i) => !i || b.top >= inner[i - 1].bottom - 1)) {
        out.push({ ...own, bottom: inner[0].top })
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
function scrollsInside(target: Element, pane: Element, dy: number) {
  for (let el: Element | null = target; el && el !== pane; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY) && (dy < 0 ? el.scrollTop > 0 : el.scrollTop < maxScroll(el) - 1)) return true
  return false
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
 * Only scrolling one takes the other along, by the rule of `walk`: exactly as far, or one of them stays while the shorter
 * side of a block waits for the longer. Nothing else does, not the cursor, nor writing, nor pictures that load: then each
 * keeps what it shows where it is, even if that leaves them apart.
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
  const ticks = { left: useRef<SVGPathElement>(null), right: useRef<SVGPathElement>(null) }
  const [height, setHeight] = useState<number>()
  /** Scrolls the page around the panes, first to where they are right under the bar, or past their end; returns what is left. */
  const page = (dy: number, past: boolean) => {
    const { box, off } = dock()
    const n = past ? dy : Math.abs(off) >= 1 && off > 0 === dy > 0 ? dy > 0 ? Math.min(dy, off) : Math.max(dy, off) : 0
    if (n) (box ?? window).scrollBy({ top: n, behavior: 'instant' })
    return dy - n
  }
  const [sync] = useState(() => makeSync(() => ({ l: L.current!, r: R.current!, view: editor.current?.view() ?? null }), start, page, found => {
    for (const side of SIDES) ticks[side].current?.setAttribute('d', found.flatMap(u => [u.head[side], u.tail[side]]).map(y => `M0 ${y + 0.5}h12`).join(''))
    // As far from the divider as the left one, which its pane's scrollbar and border keep away from it.
    ticks.right.current!.ownerSVGElement!.style.left = `${L.current!.offsetWidth - L.current!.clientWidth + 1}px`
  }))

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
      // All of it is taken, from the first event on: once the browser has begun to scroll it cannot be held back.
      on(el, 'wheel', e => {
        const w = e as WheelEvent
        if (w.ctrlKey || w.shiftKey || !w.cancelable || Math.abs(w.deltaX) > Math.abs(w.deltaY)) return
        const dy = w.deltaY * (w.deltaMode === 1 ? 16 : w.deltaMode === 2 ? el.clientHeight : 1)
        if (dy && scrollsInside(w.target as Element, el, dy)) return
        w.preventDefault()
        if (dy) sync.wheel(side, dy)
      }, { passive: false })
      on(el, 'scroll', () => sync.scrolled(side))
    }
    const ro = new ResizeObserver(sync.resized)
    for (const el of [l, r, ...r.children]) ro.observe(el)
    const mo = new MutationObserver(sync.resized)
    mo.observe(r, { childList: true, subtree: true })
    return () => { sync.stop(); offs.forEach(f => f()); ro.disconnect(); mo.disconnect() }
  }, [sync]) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  // Effects of the children come first: the preview shows `md` by now.
  useLayoutEffect(() => { sync.rendered(md) }, [md, sync])

  useImperativeHandle(ref, () => ({
    place: sync.place,
    onUpdate: sync.updated,
    show: el => {
      const { box, off } = dock()
      if (Math.abs(off) >= 1) (box ?? window).scrollBy({ top: off, behavior: 'instant' })
      sync.show(el)
    },
  }), [sync]) // eslint-disable-line react-hooks/exhaustive-deps -- refs

  // A short line on either side of the divider where an uneven block starts and ends: level while both go, apart while one waits.
  // Part of what scrolls, and one path, so that neither scrolling nor a new block has anything to do here.
  const tick = (side: Side) => (
    <svg aria-hidden width="12" height="1" className={cx('absolute top-0 overflow-visible pointer-events-none text-ink opacity-35', side === 'left' && 'right-0.5')}>
      <path ref={ticks[side]} stroke="currentColor" fill="none" />
    </svg>
  )
  // The text is equally wide in both, to the border's pixel: a paragraph is to have as many lines on either side.
  const pane = 'relative min-w-0 overflow-y-auto scroll-thin pt-3 pb-16 [overflow-anchor:none]'
  return (
    <div ref={area} data-split className="grid grid-cols-2 grid-rows-[100%]" style={{ height: height ?? '70dvh' }}>
      <div ref={L} className={cx(pane, 'border-r border-line pr-8 pl-2 -ml-2 [&_.cm-content]:pb-0!')}>{left}{tick('left')}</div>
      <div ref={R} className={cx(pane, '-mr-2 pl-8 pr-[9px] [&_.prose-myo>:first-child]:mt-0! [&_.prose-myo>:last-child]:mb-0!')} data-scroll-pane
        onClick={e => {
          const el = e.target as Element
          // Portaled layers bubble here too; a selection being made is not a click.
          if (e.defaultPrevented || !R.current!.contains(el) || el.closest(CLICKABLE + ', [role=button]') || !getSelection()?.isCollapsed) return
          sync.goTo(el, e.clientY)
        }}>{right}{tick('right')}</div>
      {import.meta.env.DEV && Debug && sync.look && <Suspense fallback={null}><Debug look={sync.look} /></Suspense>}
    </div>
  )
}

function makeSync(panes: () => { l: HTMLElement, r: HTMLElement, view: EditorView | null }, start: number | null, page: (dy: number, past: boolean) => number, mark: (found: Uneven[]) => void) {
  let md = '', blocks: Block[] | null = null, world: World | null = null
  /** The changes the preview does not show yet. */
  let since: ChangeDesc | null = null
  /** Where the two sides were left; a scroll event that finds them there is the answer to our own. */
  let state: State = START
  /** The uneven block `state.i` is, for when they are found anew. */
  let from = -Infinity
  /** What is to stay where it is on either side: places in the source and how far below the top of the pane they are. The first still there counts. */
  const seen: Record<Side, Place[]> = { left: [], right: [] }
  let caret: Place | null = null
  /** The side scrolled last. */
  let last: Side | null = null
  /** What the wheel turned by and is not done yet, and what either side is still to go by itself. */
  let owed = 0, late = { left: 0, right: 0 }, coarse = false, past = false, turned = -Infinity, ticked = 0
  /** The person did something in the editor: it may have scrolled for that. */
  let acted = false
  let opening: number | null | undefined = start
  /** The side sent far away, until the editor has measured the lines there: the other one's place was a guess. */
  let aimed: Side | null = null
  let frame = 0, ticking = 0
  /** What made it scroll, for SplitDebug. */
  let how = ''

  const pane = (side: Side) => side === 'left' ? panes().l : panes().r
  const edge = () => EDGE * parseFloat(getComputedStyle(panes().view?.contentDOM ?? panes().l).lineHeight)
  const getBlocks = () => {
    if (blocks) return blocks
    const { r } = panes()
    blocks = blocksOf(r, r.clientHeight - 2 * edge())
    if (since) for (const b of blocks) { b.from = since.mapPos(Math.min(b.from, since.length), 1); b.to = since.mapPos(Math.min(b.to, since.length), -1) }
    return blocks
  }
  const textTop = (view: EditorView) => { const { l } = panes(); return view.documentTop - l.getBoundingClientRect().top + l.scrollTop }
  const lineAt = (view: EditorView, pos: number) => view.lineBlockAt(clamp(pos, 0, view.state.doc.length))
  const getWorld = (view: EditorView) => {
    if (world) return world
    // Whole pixels of the screen, as the sides are scrolled by: what is level is then so to the pixel.
    const px = window.devicePixelRatio || 1, whole = (n: number) => Math.round(n * px) / px
    const { l, r } = panes(), zero = textTop(view), found: Uneven[] = []
    let prev = { from: -1, left: 0, right: 0, endL: 0, endR: 0 }
    const upTo = (left: number, right: number) => {
      const d = right - prev.right - left + prev.left
      if (Math.abs(d) > EVEN) found.push({ from: prev.from, head: { left: prev.left, right: prev.right }, tail: { left, right }, short: d > 0 ? 'left' : 'right', bottom: d > 0 ? Math.min(left, prev.endL) : Math.min(right, prev.endR) })
    }
    for (const b of getBlocks()) {
      const left = whole(zero + lineAt(view, b.from).top), right = whole(b.top)
      if (left < prev.left || right < prev.right) continue
      upTo(left, right)
      prev = { from: b.from, left, right, endL: zero + lineAt(view, b.to).bottom, endR: b.bottom }
    }
    upTo(l.scrollHeight, r.scrollHeight)
    // Even blocks can be a pixel or two off: the next head counts as level with the tail before it all the same.
    let level = { left: 0, right: 0 }
    for (const u of found) {
      const off = u.head.right - level.right - u.head.left + level.left
      if (Math.abs(off) <= EVEN) u.head = { left: u.head.left, right: u.head.right - off }
      level = u.tail
    }
    mark(found)
    world = { blocks: found, max: { left: Math.max(0, maxScroll(l)), right: Math.max(0, maxScroll(r)) }, height: l.clientHeight, edge: edge() }
    // Heights may have changed: where the sides are now, in the new ones.
    const at = { ...state.at }
    for (const side of SIDES) for (const s of seen[side]) {
      const y = topOf(view, side, s.from)
      if (y !== null) { at[side] = y - s.y; break }
    }
    const i = found.findIndex(u => u.from >= from), same = found[i]?.from === from
    state = { at, i: i < 0 ? found.length : i, torn: state.torn && same, hand: state.hand && same }
    return world
  }
  const put = (next: State) => { state = next; from = world!.blocks[next.i]?.from ?? Infinity }
  const topOf = (view: EditorView, side: Side, from: number) => {
    if (side === 'right') return getBlocks().find(b => b.from === from)?.top ?? null
    // As it is shown: the editor's own table of heights can be a pixel or two off.
    const { l } = panes(), pos = Math.min(from, view.state.doc.length), { node } = view.domAtPos(pos)
    const row = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
    return row && view.posAtDOM(row) === pos ? row.getBoundingClientRect().top - l.getBoundingClientRect().top + l.scrollTop : textTop(view) + lineAt(view, pos).top
  }

  /** To whole pixels of the screen, or the two would round each their own way. */
  const write = (left: number, right: number) => {
    const { l, r } = panes(), px = window.devicePixelRatio || 1
    const to = { left: Math.round(left * px) / px, right: Math.round(right * px) / px }
    if (l.scrollTop !== to.left) l.scrollTop = to.left
    if (r.scrollTop !== to.right) r.scrollTop = to.right
    const at = { ...state.at }
    for (const side of SIDES) { const y = pane(side).scrollTop; at[side] = Math.abs(y - to[side]) < 1 ? to[side] : y }
    state = { ...state, at }
  }
  const see = (view: EditorView) => {
    const { l, r } = panes(), { at } = state, place = (side: Side, from: number): Place => ({ from, y: (topOf(view, side, from) ?? 0) - at[side] })
    const shown = ({ y }: Place) => y >= -1 && y < l.clientHeight
    // The first that starts in sight; what is cut off at the top may grow upwards.
    const top = view.lineBlockAtHeight(at.left - textTop(view)), cut = place('left', top.from)
    const next = !shown(cut) && top.to < view.state.doc.length ? place('left', top.to + 1) : cut
    seen.left = [shown(next) ? next : cut]
    const own = place('left', lineAt(view, view.state.selection.main.head).from)
    caret = shown(own) ? own : null
    const all = getBlocks(), inR = all.filter(b => b.top >= at.right - 1 && b.top < at.right + r.clientHeight), over = all.findLast(b => b.top < at.right - 1)
    seen.right = [...inR, ...over ? [over] : []].map(b => ({ from: b.from, y: b.top - at.right }))
  }

  /** `side` goes by `dy`, or, `free`, has gone; returns what is left at the end of both. */
  const drive = (view: EditorView, side: Side, dy: number, free: boolean) => {
    const all = getWorld(view), was = state.at[side]
    // The wheel pushes both as one, whichever it is over. What the browser scrolls has moved by itself: coming to the shorter
    // side of a block that is apart, that one goes alone, or the longer would have to rush after it.
    if (!free) state = { ...state, hand: false }
    else if (side !== last) state = { ...state, hand: last !== null && state.torn && all.blocks[state.i]?.short === side }
    last = side
    const { rest, late: more, ...next } = walk(all, state, side, dy, free)
    put(next)
    if (free) {
      late[other(side)] += Math.sign(dy) * more
      if (Math.abs(dy) > all.height) aimed = side
    }
    const behind = free ? Math.sign(dy) * more : 0, own = free ? was + dy : next.at[side]
    write(side === 'left' ? own : next.at.left - behind, side === 'left' ? next.at.right - behind : own)
    see(view)
    if (late.left || late.right) tick()
    return rest * Math.sign(dy)
  }
  /** Where both are when `side` was scrolled from the start to `top`. */
  const pathTo = (view: EditorView, side: Side, top: number): State => {
    const { rest: _, late: __, ...next } = walk(getWorld(view), START, side, top, true)
    return { ...next, at: { ...next.at, [side]: top } }
  }
  const match = (view: EditorView, side: Side, top: number) => {
    put(pathTo(view, side, top)); late = { left: 0, right: 0 }
    write(state.at.left, state.at.right)
    see(view)
  }
  const part = (n: number, ms: number) => Math.abs(n) < 1 ? n : n * (1 - Math.exp(-ms / EASE_MS))
  const tick = () => { ticking ||= requestAnimationFrame(step) }
  const step = (now: number) => {
    ticking = 0
    const { view } = panes(), ms = clamp(now - ticked, 8, 34), px = window.devicePixelRatio || 1
    ticked = now
    if (!view) return
    if (late.left || late.right) {
      const n = { left: part(late.left, ms), right: part(late.right, ms) }
      late = { left: late.left - n.left, right: late.right - n.right }
      write(state.at.left + n.left, state.at.right + n.right)
      see(view)
      if (!late.left && !late.right && aimed) later(() => later(measure))
    }
    // What is less than a pixel waits for the next event.
    const n = Math.trunc((coarse ? part(owed, ms) : owed) * px) / px || Math.trunc(Math.sign(owed) * Math.min(1, Math.abs(owed)) * px) / px
    if (n) {
      owed -= n
      const rest = page(n, false), over = rest && drive(view, turning, rest, false)
      if (over) { if (past) page(over, true); else owed = 0 }
    }
    if (late.left || late.right || Math.abs(owed) * px >= 1) tick()
  }
  let turning: Side = 'left'

  /** Heights or the text changed: each side keeps what it shows. */
  const measure = () => {
    const { l, view } = panes()
    if (!view) return
    world = null
    getWorld(view)
    if (opening !== undefined) return match(view, 'left', opening === null ? 0 : clamp(textTop(view) + lineAt(view, opening).top - edge(), 0, Math.max(0, maxScroll(l))))
    // The editor scrolled for what was done in it: that counts as scrolling, once the rest is in place.
    const gone = acted ? l.scrollTop - state.at.left : 0
    acted = false
    if (import.meta.env.DEV && Math.abs(gone) >= 1) how = '编辑器'
    if (Math.abs(gone) >= 1) return void drive(view, 'left', gone, true)
    if (aimed && !late.left && !late.right) { match(view, aimed, state.at[aimed]); aimed = null; return }
    write(state.at.left, state.at.right)
    see(view)
  }
  const again = () => { blocks = null; measure() }
  const later = (fn: () => void) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = 0; fn() }) }

  return {
    edge,
    look: import.meta.env.DEV ? (): Look | null => { const { l, r, view } = panes(); return view && { l, r, view, world, blocks, state, late, owed, last, how } } : undefined,
    stop() { cancelAnimationFrame(frame); cancelAnimationFrame(ticking); frame = ticking = 0 },
    open() {
      again()
      // Once more when the editor has measured the lines it shows.
      later(() => later(() => { again(); opening = undefined }))
    },
    place: () => {
      const { l, view } = panes()
      return view && l.scrollTop > 0 ? view.lineBlockAtHeight(l.scrollTop + edge() - textTop(view)).from : null
    },
    /** Goes to an element of the preview, and to its source. */
    show(el: HTMLElement) {
      const { r, view } = panes()
      if (!view) return
      if (import.meta.env.DEV) how = '目录'
      getWorld(view)
      const next = pathTo(view, 'right', clamp(el.getBoundingClientRect().top - r.getBoundingClientRect().top + r.scrollTop - edge(), 0, Math.max(0, maxScroll(r)))), { at } = state
      late = { left: next.at.left - at.left, right: next.at.right - at.right }
      put({ ...next, at }); owed = 0; opening = undefined; aimed = 'right'
      tick()
    },
    wheel(side: Side, dy: number) {
      const now = performance.now()
      if (aimed) late = { left: 0, right: 0 }
      opening = undefined; aimed = null
      if (now - turned > TURN_MS || side !== turning) {
        owed = 0; ticked = now - 16
        coarse = Math.abs(dy) >= NOTCH
        // As the browser does: what is left of a turn that got to the end does not go on to the page.
        past = SIDES.every(s => dy > 0 ? state.at[s] >= maxScroll(pane(s)) - 1 : state.at[s] < 1)
      } else if (dy > 0 !== owed > 0) owed = 0
      turned = now; turning = side
      if (import.meta.env.DEV) how = coarse ? '滚轮（一格格）' : '滚轮（连续）'
      last ??= side
      owed += dy
      tick()
    },
    scrolled(side: Side) {
      const { view } = panes()
      if (!view || opening !== undefined) return
      getWorld(view)
      const dy = pane(side).scrollTop - state.at[side]
      if (import.meta.env.DEV && Math.abs(dy) >= 1) how = acted ? '编辑器' : '浏览器（滚动条、键盘、触摸）'
      if (Math.abs(dy) >= 1) drive(view, side, dy, true)
    },
    resized() { space(panes().r, md); again() },
    rendered(next: string) { md = next; since = null; space(panes().r, md); again() },
    updated(u: ViewUpdate) {
      const own = u.selectionSet || u.transactions.some(t => t.scrollIntoView)
      if (u.docChanged) {
        const to = (n: number, side: number) => u.changes.mapPos(Math.min(n, u.changes.length), side)
        since = since ? since.composeDesc(u.changes.desc) : u.changes.desc
        // Writing keeps the line written in; someone else's keeps what is at the top.
        if (own && caret && !acted) seen.left = [caret]
        for (const s of seen.left) s.from = to(s.from, own ? -1 : 1)
        for (const s of seen.right) s.from = to(s.from, 1)
        caret = null
        for (const b of blocks ?? []) { b.from = to(b.from, 1); b.to = to(b.to, -1) }
        if (opening) opening = to(opening, -1)
        if (from > 0 && from < Infinity) from = to(from, 1)
      }
      if (u.docChanged || u.geometryChanged) world = null
      if (own) { acted = true; opening = undefined } else if (!u.docChanged && !u.geometryChanged) return
      // The editor may not be measured from within its own update.
      if (opening === undefined) later(measure)
    },
    /** The source of what was pressed comes beside it, with the cursor in sight. */
    goTo(el: Element, y: number) {
      const { l, r, view } = panes()
      if (!view) return
      const hit = el.closest('[data-myo-at]')
      if (!hit || !r.contains(hit)) return
      const [from, to] = placeOf(hit), box = boxOf(hit).getBoundingClientRect()
      const end = clamp(to, 0, view.state.doc.length), down = clamp((y - box.top) / box.height, 0, 1)
      let row = view.state.doc.lineAt(Math.min(from, end))
      const rows = view.state.doc.lineAt(end).number - row.number
      // Of a block of several lines, the one as far down it.
      if (rows > 0) row = view.state.doc.line(row.number + Math.min(rows, Math.floor(down * (rows + 1))))
      view.dispatch({ selection: { anchor: Math.max(row.from, from) } })
      view.focus()
      const place = () => {
        const zero = textTop(view), top = zero + lineAt(view, from).top, bottom = zero + lineAt(view, end).bottom
        const { blocks } = getWorld(view), i = blocks.findIndex(u => u.from >= from)
        put({ ...state, i: i < 0 ? blocks.length : i, torn: blocks[i]?.from === from, hand: false })
        write(Math.min(top + down * (bottom - top) - (y - l.getBoundingClientRect().top), zero + view.lineBlockAt(row.from).top - edge()), state.at.right)
        see(view)
      }
      if (import.meta.env.DEV) how = '点预览'
      place()
      later(place)
    },
  }
}
