import { EditorSelection, RangeSet, StateEffect, StateField, type EditorState, type Range } from '@codemirror/state'
import { BlockWrapper, Decoration, EditorView, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { blocksOf, EVEN, follow, lineAt, makeLag, sourceOf, space, type Block, type Driver, type Panes, type Place } from './split-blocks'
import type { Side } from './split-walk'

/**
 * 「剪开」: neither pane scrolls, the page does, and both sides of every block are equally high: the shorter one is followed
 * by blank space. Within it the block sticks below the bars while the longer side goes by. Scrolling is all the browser's:
 * sticky positions do it, no script runs for it.
 */

/** Blank space after a block of the source. */
interface Gap {
  from: number
  to: number
  size: number
  /** Where below the top of what scrolls the block sticks. */
  top: number
  /** So much of the space is above the block instead, see `hold`. */
  held: number
}
interface Gaps { gaps: Gap[], deco: DecorationSet, wraps: RangeSet<BlockWrapper> }

class Blank extends WidgetType {
  constructor(readonly height: number) { super() }
  eq(other: Blank) { return other.height === this.height }
  toDOM() { const el = document.createElement('div'); el.className = 'cm-split-blank'; el.ariaHidden = 'true'; this.updateDOM(el); return el }
  updateDOM(el: HTMLElement) { el.style.height = `${this.height}px`; return true }
  get estimatedHeight() { return this.height }
  /** Left to the browser, a press here drags: it scrolls, and puts the cursor in some line nearby. */
  ignoreEvent() { return false }
}

const setGaps = StateEffect.define<Gap[]>()
const NONE: Gaps = { gaps: [], deco: Decoration.none, wraps: RangeSet.empty }

/**
 * Around each block with space after it, a box as high as both, and in it one that sticks around the block's lines. That one
 * may be neither the first nor the last thing in the outer: the editor takes how far those are from the box's edges for
 * height of theirs. Hence the space above, which is usually empty; it belongs to the line before.
 */
function build(state: EditorState, all: Gap[]): Gaps {
  const gaps: Gap[] = [], deco: Range<Decoration>[] = [], wraps: Range<BlockWrapper>[] = []
  let end = -1
  for (const g of all) {
    if (g.from > g.to || g.to > state.doc.length) continue
    const first = state.doc.lineAt(g.from), last = state.doc.lineAt(g.to)
    if (first.from <= end) continue
    const sticks = first.from - 1 > end && last.length > 0, held = sticks ? g.held : 0
    if (sticks) {
      deco.push(Decoration.widget({ widget: new Blank(held), block: true, side: 1001 }).range(first.from - 1))
      wraps.push(BlockWrapper.create({ tagName: 'div', rank: 1, attributes: { class: 'cm-split-box' } }).range(first.from - 1, last.to))
      wraps.push(BlockWrapper.create({ tagName: 'div', rank: 0, attributes: { class: 'cm-split-stick', style: `top: ${g.top}px` } }).range(first.from, last.from))
    }
    deco.push(Decoration.widget({ widget: new Blank(g.size - held), block: true, side: 1000 }).range(last.to))
    gaps.push(held === g.held ? g : { ...g, held })
    end = last.to
  }
  return { gaps, deco: Decoration.set(deco, true), wraps: BlockWrapper.set(wraps, true) }
}

const gapsOf = (view: EditorView): Gap[] => view.state.field(field, false)?.gaps ?? []

/** The boxes that stick, with the space above, whose lower end is where the box would be otherwise. */
const boxesOf = (view: EditorView) => [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-split-stick')].map(el => {
  const { top: y, bottom } = el.getBoundingClientRect(), around = el.parentElement!.getBoundingClientRect()
  return { el, y, bottom, off: y - el.previousElementSibling!.getBoundingClientRect().bottom, from: el.previousElementSibling!.getBoundingClientRect().top, to: around.bottom }
})
/** Where a line is on the screen. The editor's own table of heights is a guess again for lines that something was just marked in. */
function seenAt(view: EditorView, pos: number, sticks = false) {
  const { node } = view.domAtPos(pos), row = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line')
  if (!row) return view.documentTop + lineAt(view, pos).top
  const box = sticks ? null : row.closest('.cm-split-stick')
  return row.getBoundingClientRect().top - (box ? box.getBoundingClientRect().top - box.previousElementSibling!.getBoundingClientRect().bottom : 0)
}
/** Above the block, where that sticks, the space stands for its very start; below, for its end. Null outside of any. */
function edgeAt(view: EditorView, e: MouseEvent) {
  const box = boxesOf(view).find(b => e.clientY >= b.from && e.clientY < b.to && (e.clientY < b.y || e.clientY >= b.bottom))
  const pos = box ? view.posAtDOM(box.el) : null, blank = !box && e.target instanceof Element && e.target.closest('.cm-split-blank')
  if (box && e.clientY < box.y) return view.state.doc.lineAt(pos!).from
  if (blank) return view.state.doc.lineAt(view.posAtDOM(blank)).to
  const g = box && gapsOf(view).find(g => view.state.doc.lineAt(g.from).from <= pos! && pos! <= g.to)
  return g ? view.state.doc.lineAt(g.to).to : null
}
/** A press in the space, and dragging on from there. */
const pressed = EditorView.mouseSelectionStyle.of((view, event) => {
  const at = event.button === 0 ? edgeAt(view, event) : null
  if (at === null) return null
  let anchor = at, { selection } = view.state
  return {
    get(e, extend) {
      const head = edgeAt(view, e) ?? view.posAtCoords({ x: e.clientX, y: e.clientY }, false)
      return EditorSelection.single(extend ? selection.main.anchor : anchor, head)
    },
    update(u) { if (u.docChanged) { anchor = u.changes.mapPos(anchor); selection = selection.map(u.changes) } },
  }
})

const field: StateField<Gaps> = StateField.define<Gaps>({
  create: () => NONE,
  update(value, tr) {
    let { gaps } = value
    if (tr.docChanged && gaps.length) gaps = gaps.map(g => ({ ...g, from: tr.changes.mapPos(g.from, 1), to: tr.changes.mapPos(g.to, -1) }))
    for (const e of tr.effects) if (e.is(setGaps)) gaps = e.value
    return gaps === value.gaps ? value : build(tr.state, gaps)
  },
  provide: f => [EditorView.decorations.from(f, v => v.deco), EditorView.blockWrappers.from(f, v => v.wraps), pressed],
})

/** Parts of the editor's view state that are not public (@codemirror/view 6.44). */
interface Inner {
  state: EditorState
  visibleTop: number
  visibleBottom: number
  scrollAnchorHeight: number
  lineBlockAt(pos: number): { top: number, bottom: number }
  lineBlockAtHeight(height: number): { from: number, top: number }
  scrollAnchorAt?(offset: number): { from: number, top: number }
  getViewport?(bias: number, target: unknown): { from: number, to: number }
  viewportIsAppropriate?(viewport: { from: number, to: number }, bias?: number): boolean
}
const innerOf = (view: EditorView) => (view as unknown as { viewState: Inner }).viewState

/** How far below the bars the line is that is kept or jumped to, in pixels. What sticks does so right at them. */
const EDGE = 24
/** Up to so many lines the editor draws all of them. */
const ALL = 2000

/**
 * The editor draws only the lines about where it is scrolled to, and guesses how high the others are, those it has drawn
 * before included: space made up from guesses changes while scrolling. So all of them are drawn, unless there are very many.
 * Then what sticks, which has long left there, is drawn all the same; and what is drawn begins and ends outside of these
 * blocks, for `build` needs all of a block's parts to be there.
 */
function keepDrawn(view: EditorView, changing: () => void) {
  type Span = { from: number, to: number }
  const inner = innerOf(view), { getViewport, viewportIsAppropriate, scrollAnchorAt } = inner
  if (!getViewport || !viewportIsAppropriate || !scrollAnchorAt) return () => {}
  const whole = (v: Span): Span => {
    let { from, to } = v
    const { doc } = inner.state
    if (doc.lines <= ALL) return from === 0 && to === doc.length ? v : { from: 0, to: doc.length }
    for (const g of inner.state.field(field, false)?.gaps ?? []) {
      const start = doc.lineAt(Math.max(0, doc.lineAt(g.from).from - 1)).from, end = doc.lineAt(g.to).to
      const near = inner.lineBlockAt(g.from).top < inner.visibleBottom + 500 && inner.lineBlockAt(g.to).bottom > inner.visibleTop - 500
      if (near || (start < v.from && v.from <= end)) from = Math.min(from, start)
      if (near || (start <= v.to && v.to < end)) to = Math.max(to, end)
    }
    return from === v.from && to === v.to ? v : { from, to }
  }
  inner.getViewport = (bias, target) => {
    const v = getViewport.call(inner, bias, target), n = whole(v)
    return n === v ? v : new (v.constructor as new (from: number, to: number) => Span)(n.from, n.to)
  }
  inner.viewportIsAppropriate = (v, bias) => whole(v) === v && (inner.state.doc.lines <= ALL || viewportIsAppropriate.call(inner, v, bias))
  // Asked for before each update of what is drawn, for the editor to scroll by what its heights change by. With all lines
  // drawn those of the page are the truth, and `settle` does it; the editor's guesses would move the page at every click.
  inner.scrollAnchorAt = offset => {
    if (inner.state.doc.lines > ALL) return scrollAnchorAt.call(inner, offset)
    changing()
    return { from: 0, top: 0 }
  }
  return () => Object.assign(inner, { getViewport, viewportIsAppropriate, scrollAnchorAt })
}

/** A block of the preview with space after it, and where it sticks. */
interface Row { b: Block, size: number, top: number }
/** Where to draw the space, from the top of the pane: behind all of the block, which covers it where it is. */
interface Drawn { top: number, height: number, size: number }

/** `dock`: what scrolls, and what of the window is left below the bars. */
export function makeCut(panes: () => Panes, dock: () => { box: HTMLElement | null, top: number, bottom: number, from: number }): Driver {
  let on = false, md = '', blocks: Block[] | null = null, end = 0, rows: Row[] = []
  const lag = makeLag()
  let offs: (() => void)[] = []
  let drawing: EditorView | null = null, undraw = () => {}
  /** This is our own doing. */
  let busy = false, queued = false, rounds = 0
  /** The last thing done in the editor was to write in the cursor's line, or it scrolls to something by itself. */
  let typed = false, shown = false
  let holding = false, waiting = false, aiming = 0

  const by = (dy: number) => { if (Math.abs(dy) >= 0.5) (dock().box ?? window).scrollBy({ top: dy, behavior: 'instant' }) }
  const scrolled = () => { const { box } = dock(); return box ? box.scrollTop : window.scrollY }
  /** The line at the top of what is in sight and the cursor's, with where they are, before the editor changes. */
  interface Mark { pos: number, y: number, sticks: boolean }
  /** Where the cursor's line begins, and how long the text is, as of the last update: while the next is made the state is the new one already, and the lines are not. */
  let head = 0, size = 0
  const known = (view: EditorView) => { head = view.state.doc.lineAt(view.state.selection.main.head).from; size = view.state.doc.length }
  let marks: { top: Mark, caret: Mark | null, scroll: number } | null = null
  const mark = (view: EditorView) => {
    const { top, bottom } = dock()
    const at = (pos: number, sticks: boolean): Mark => ({ pos, sticks, y: seenAt(view, pos, sticks) })
    const caret = at(head, true)
    const first = innerOf(view).lineBlockAtHeight(top + EDGE - view.documentTop)
    return { top: at(Math.min(first.from, size), false), caret: caret.y > top - 10 && caret.y < bottom ? caret : null, scroll: scrolled() }
  }
  /** The editor may also look and then change nothing: a frame later the page may be scrolled, and what sticks is elsewhere. */
  const remember = () => {
    const { view } = panes()
    if (!view || busy || holding || marks) return
    marks = mark(view)
    requestAnimationFrame(() => { if (!queued) marks = null })
  }
  const send = (view: EditorView, gaps: Gap[]) => {
    busy = true
    view.dispatch({ effects: view.state.field(field, false) ? setGaps.of(gaps) : [StateEffect.appendConfig.of(field)] })
    if (gaps.length && !gapsOf(view).length) view.dispatch({ effects: setGaps.of(gaps) })
    // It is told where to stay scrolled below, not to find that out from heights that just changed.
    innerOf(view).scrollAnchorHeight = -1
    busy = false
  }

  /** Both sides of the blocks as they would be without any space, and how much each lacks. */
  const plan = (view: EditorView) => {
    const { l } = panes(), { top, bottom, from: base } = dock(), had = gapsOf(view)
    const zero = view.documentTop - l.getBoundingClientRect().top
    let i = 0, before = 0
    const own = (pos: number, side: 'top' | 'bottom') => {
      const y = lineAt(view, pos)[side]
      while (i < had.length && (side === 'top' ? had[i].from < pos : had[i].from <= pos)) before += had[i++].size
      return zero + y - before
    }
    const rows: { b: Block, left: number, leftEnd: number }[] = []
    let last = { left: -Infinity, right: -Infinity }
    for (const b of blocks!) {
      const left = own(b.from, 'top')
      if (left < last.left || b.top < last.right) continue
      last = { left, right: b.top }
      rows.push({ b, left, leftEnd: b.head ? left : own(b.to, 'bottom') })
    }
    const all = zero + view.contentHeight - had.reduce((n, g) => n + g.size, 0)
    const left: Gap[] = [], right: Row[] = [], drawn: Record<Side, Drawn[]> = { left: [], right: [] }, sum = { left: 0, right: 0 }
    let over = rows.length ? rows[0].b.top - rows[0].left : 0
    rows.forEach(({ b, left: y, leftEnd }, k) => {
      const next = rows[k + 1], d = over + (next?.b.top ?? end) - b.top - (next?.left ?? all) + y
      over = d
      if (b.head || Math.abs(d) <= EVEN) return
      const side = d > 0 ? 'left' : 'right', height = side === 'left' ? leftEnd - y : b.bottom - b.top
      const was = side === 'left' ? had.find(g => g.from === b.from)?.size : undefined
      const size = was !== undefined && Math.abs(was - Math.abs(d)) < 0.5 ? was : Math.abs(d)
      over -= Math.sign(d) * size
      // Higher than what is in sight, it sticks once its end is.
      const sticks = Math.round(Math.min(top, bottom - height) - base)
      drawn[side].push({ top: (side === 'left' ? y : b.top) + sum[side], height: height + size, size })
      sum[side] += size
      if (side === 'left') left.push({ from: b.from, to: b.to, size, top: sticks, held: 0 })
      else right.push({ b, size, top: sticks })
    })
    return { left, right, drawn }
  }

  /** The preview is only what was rendered, nobody else's nodes: a block that needs space is put in a box with it, and stays there. */
  const room = (all: Row[]) => {
    const { r } = panes(), kept = new Set<Element>()
    for (const { b, size, top } of all) {
      // Only what is in nothing else: tabs and the like look for their parts right in them. The rest has the space below it and does not stick.
      const loose = !!b.el.parentElement!.closest('[data-myo-at]')
      let el = b.el
      if (!loose) while (!el.matches('.prose-myo > *, [data-room] > *')) el = el.parentElement!
      let box = loose ? el : el.parentElement!
      if (!loose && !box.matches('[data-room]')) {
        const at = document.createElement('div')
        at.dataset.room = ''
        el.parentElement!.insertBefore(at, el)
        // Where there is moveBefore, what is embedded in it does not load again.
        const { moveBefore } = at as unknown as { moveBefore?: (el: Element, before: null) => void }
        if (moveBefore) moveBefore.call(at, el, null)
        else at.appendChild(el)
        box = at
      }
      if (!loose && !el.style.getPropertyValue('--own')) el.style.setProperty('--own', getComputedStyle(el).backgroundColor)
      kept.add(box)
      box.dataset.space = ''
      box.style.setProperty('--space', `${size}px`); box.style.setProperty('--stick', `${top}px`)
    }
    for (const el of r.querySelectorAll<HTMLElement>('[data-space]')) if (!kept.has(el)) delete el.dataset.space
  }
  const draw = (side: Side, all: Drawn[]) => {
    const layer = panes()[side === 'left' ? 'l' : 'r'].querySelector<HTMLElement>(':scope > [data-blanks]')
    if (!layer) return
    while (layer.children.length > all.length) layer.lastChild!.remove()
    all.forEach(({ top, height, size }, i) => {
      const el = (layer.children[i] ?? layer.appendChild(document.createElement('div'))) as HTMLElement
      el.dataset.blank = String(Math.round(size))
      el.style.top = `${top}px`; el.style.height = `${height}px`
    })
  }

  /** Finds the space anew; `preview`, its heights may have changed too. What is being read or written stays where it is. */
  const settle = (preview: boolean) => {
    const { r, view } = panes()
    if (!on || !view) return
    if (holding) { waiting = true; return }
    if (drawing !== view) { undraw(); known(view); undraw = keepDrawn(view, remember); drawing = view; preview = true }
    const { top, bottom, from } = dock()
    r.style.setProperty('--landing', `${top - from + EDGE}px`)
    // In the editor something may have changed already; `marks` is from before that.
    const { top: first, caret, scroll } = marks ?? mark(view), line = typed && caret && view.state.doc.lineAt(caret.pos).from === caret.pos ? caret : first
    marks = null
    view.lineBlockAtHeight(0) // Has it measure what it is still to.
    // Without the space the page may be too short for where it is scrolled to.
    r.style.minHeight = `${r.offsetHeight}px`
    if (preview || !blocks) {
      r.dataset.plain = ''; rows = []
      blocks = blocksOf(r, bottom - top)
      for (const b of blocks) lag.follow(b)
      end = (r.querySelector('.prose-myo') ?? r).getBoundingClientRect().bottom - r.getBoundingClientRect().top
      delete r.dataset.plain
    }
    const { left, right, drawn } = plan(view), had = gapsOf(view)
    if (right.length !== rows.length || right.some((n, i) => n.b.el !== rows[i].b.el || n.size !== rows[i].size || n.top !== rows[i].top)) { room(right); rows = right }
    if (left.length !== had.length || left.some((g, i) => (['from', 'to', 'size', 'top', 'held'] as const).some(k => g[k] !== had[i][k]))) send(view, left)
    draw('left', drawn.left); draw('right', drawn.right)
    r.style.minHeight = ''
    if (!shown) by(seenAt(view, Math.min(line.pos, view.state.doc.length), line.sticks) + scrolled() - line.y - scroll)
    shown = false
  }
  const queue = () => {
    if (queued) return
    queued = true
    const run = () => { queued = false; settle(false) }
    // Before the next frame, but not from within the editor's own update. Should heights not come to rest, not for ever.
    if (++rounds < 5) queueMicrotask(run)
    else requestAnimationFrame(run)
    if (rounds === 1) requestAnimationFrame(() => { rounds = 0 })
  }

  /**
   * The editor finds what is under the pointer, or above the cursor, by the heights it knows, and a block that sticks is not
   * where those say. While it looks, the space above the block has it there: nothing moves on the screen.
   */
  const hold = () => {
    const { view } = panes()
    if (!view || view.composing || holding) return false
    const all = boxesOf(view).filter(b => b.off > 0.5).map(b => ({ pos: view.posAtDOM(b.el), n: b.off }))
    if (!all.length) return false
    send(view, gapsOf(view).map(g => { const s = all.find(s => s.pos >= view.state.doc.lineAt(g.from).from && s.pos <= g.to); return s ? { ...g, held: Math.min(s.n, g.size) } : g }))
    return holding = true
  }
  const release = () => requestAnimationFrame(() => {
    const { view } = panes()
    if (!holding) return
    holding = false
    if (!view || !on) return
    if (gapsOf(view).some(g => g.held)) send(view, gapsOf(view).map(g => ({ ...g, held: 0 })))
    if (waiting) { waiting = false; settle(true) }
  })

  /** Scrolls by what `off` says, and again while the editor measures the lines it finds there. */
  const aim = (off: () => number) => {
    cancelAnimationFrame(aiming)
    let left = 4
    const step = () => { by(off()); aiming = --left ? requestAnimationFrame(step) : 0 }
    step()
  }

  return {
    open(at: Place | null) {
      const { l } = panes()
      on = true
      const listen = (el: HTMLElement | Window, type: string, fn: (e: Event) => void) => { el.addEventListener(type, fn, true); offs.push(() => el.removeEventListener(type, fn, true)) }
      listen(l, 'pointerdown', hold)
      listen(window, 'pointerup', release); listen(window, 'pointercancel', release)
      listen(l, 'keydown', e => { if (/^(Arrow(Up|Down)|Page(Up|Down))$/.test((e as KeyboardEvent).key) && hold()) release() })
      listen(l, 'drop', () => { if (hold()) release() })
      settle(true)
      if (at) aim(() => { const { view } = panes(); return view ? view.documentTop + lineAt(view, at.from).top - dock().top - at.y : 0 })
    },
    stop() {
      const { r, view } = panes()
      on = holding = waiting = false
      r.style.removeProperty('--landing')
      cancelAnimationFrame(aiming)
      offs.forEach(f => f()); offs = []
      for (const el of r.querySelectorAll<HTMLElement>('[data-space]')) delete el.dataset.space
      undraw(); undraw = () => {}; drawing = blocks = null
      draw('left', []); draw('right', [])
      if (view && gapsOf(view).length) send(view, [])
    },
    spot() {
      const { view } = panes(), { top } = dock()
      if (!view || view.documentTop >= top - 1) return null
      const block = view.lineBlockAtHeight(top + EDGE - view.documentTop)
      const box = boxesOf(view).find(b => b.off > 0.5 && b.from < top + EDGE && b.to > top + EDGE)
      return box ? { from: view.posAtDOM(box.el), y: box.y - top } : { from: block.from, y: view.documentTop + block.top - top }
    },
    show(el) { cancelAnimationFrame(aiming); el.scrollIntoView({ block: 'start', behavior: 'instant' }) },
    goTo(el, y) {
      const { view } = panes(), at = sourceOf(panes(), el, y)
      if (!view || !at) return
      const { top } = dock()
      view.dispatch({ selection: { anchor: Math.max(at.row.from, at.from) }, effects: EditorView.scrollIntoView(at.row.from, { y: 'nearest', yMargin: top + EDGE }) })
      view.focus()
    },
    rendered(next) { md = next; lag.shown(md, panes().view); if (on) space(panes().r, md); settle(true) },
    resized() { if (on) space(panes().r, md); settle(true) },
    updated(u: ViewUpdate) {
      known(u.view)
      if (!on || busy) return
      if (u.docChanged) {
        lag.edited(u)
        for (const b of blocks ?? []) follow(b, u.changes.desc)
        // The preview comes after, and its pictures later still: until then that line is the one to stay.
        if (u.selectionSet) typed = true
        if (marks) for (const m of [marks.top, marks.caret]) if (m) m.pos = u.changes.mapPos(Math.min(m.pos, u.changes.length), -1)
      } else if (u.selectionSet) typed = false
      if (u.transactions.some(t => t.scrollIntoView)) shown = !marks?.caret
      if (u.docChanged || u.geometryChanged) queue()
      else if (!queued) marks = null
    },
  }
}
