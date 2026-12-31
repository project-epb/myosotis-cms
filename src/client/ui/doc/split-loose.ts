import { blocksOf, clamp, edgeOf, lineAt, maxScroll, sourceOf, space, spotOf, textTop, type Driver, type Panes, type Place } from './split-blocks'
import { other, type Side } from './split-walk'

/** Where the two sides show the same, as a share of the pane's height; it goes to either end as they do. */
const LINE = 0.4
/** For so many panes' heights from the start, and before the end, it is on its way. */
const NEAR_START = 1, NEAR_END = 1.2

/** `y` on one side to the other, between places known on both. */
function across(y: number, from: number[], to: number[]) {
  let i = from.findIndex(v => v > y)
  if (i < 0) i = from.length - 1
  i = Math.max(i, 1)
  const span = from[i] - from[i - 1]
  return to[i - 1] + (span > 0 ? (y - from[i - 1]) / span : 0) * (to[i] - to[i - 1])
}

/** The ways that leave all scrolling to the browser: 「对齐线」, 「按比例」 and 「各滚各的」. */
export function makeLoose(panes: () => Panes, way: 'line' | 'share' | 'free'): Driver {
  let md = '', lead: Side = 'left', frame = 0, tries = 0
  let opening: Place | null = null
  let knots: Record<Side, number[]> | null = null
  /** Where a pane was put: finding it there is not the person scrolling. */
  const put: Record<Side, number> = { left: -1, right: -1 }
  const pane = (side: Side) => side === 'left' ? panes().l : panes().r
  const write = (side: Side, top: number) => { const el = pane(side); el.scrollTop = top; put[side] = el.scrollTop }

  const getKnots = () => {
    if (knots) return knots
    const { l, r, view } = panes(), zero = textTop(panes()), left = [0], right = [0]
    for (const b of blocksOf(r, r.clientHeight)) {
      const top = Math.max(zero + lineAt(view!, b.from).top, left.at(-1)!)
      left.push(top); right.push(b.top)
      if (!b.head) { left.push(Math.max(zero + lineAt(view!, b.to).bottom, top)); right.push(b.bottom) }
    }
    left.push(Math.max(l.scrollHeight, left.at(-1)!)); right.push(Math.max(r.scrollHeight, right.at(-1)!))
    return knots = { left, right }
  }
  const lineOf = (el: HTMLElement) => {
    const h = el.clientHeight, max = maxScroll(el), top = clamp(el.scrollTop, 0, max)
    if (max <= 0) return 0
    const fit = Math.min(1, max / (h * (NEAR_START + NEAR_END))), start = top / (h * NEAR_START * fit), end = (max - top) / (h * NEAR_END * fit)
    return h * (start < 1 ? LINE * start : end < 1 ? 1 - (1 - LINE) * end : LINE)
  }
  const follow = (by: 'line' | 'share' | 'free') => {
    if (by === 'free' || !panes().view) return
    const a = pane(lead), to = other(lead), b = pane(to), max = Math.max(0, maxScroll(b))
    if (by === 'share') return write(to, maxScroll(a) > 0 ? a.scrollTop / maxScroll(a) * max : 0)
    const k = getKnots(), line = lineOf(a)
    write(to, clamp(across(a.scrollTop + line, k[lead], k[to]) - line, 0, max))
  }
  /** Heights changed, or it is just opening, which the editor measures its lines during. */
  const again = () => {
    const { view } = panes()
    if (!view) return
    knots = null
    if (tries) { lead = 'left'; write('left', opening ? textTop(panes()) + lineAt(view, opening.from).top - opening.y : 0) }
    follow(tries && way === 'free' ? 'line' : way)
  }
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { again(); if (tries && --tries) later() }) }

  return {
    open(at) { opening = at; tries = 3; again(); later() },
    stop() { cancelAnimationFrame(frame); tries = 0 },
    spot: () => spotOf(panes()),
    scrolled(side) {
      if (tries || Math.abs(pane(side).scrollTop - put[side]) < 1) return
      put[side] = -1; lead = side
      follow(way)
    },
    show(el) { const { r } = panes(); tries = 0; r.scrollTop += el.getBoundingClientRect().top - r.getBoundingClientRect().top - edgeOf(panes()) },
    goTo(el, y) {
      const { l, view } = panes(), at = sourceOf(panes(), el, y)
      if (!view || !at) return
      tries = 0
      view.dispatch({ selection: { anchor: Math.max(at.row.from, at.from) } })
      view.focus()
      write('left', textTop(panes()) + lineAt(view, at.row.from).top + l.getBoundingClientRect().top - y)
    },
    rendered(next) { md = next; space(panes().r, md); again() },
    resized() { space(panes().r, md); again() },
    updated(u) {
      if (u.docChanged && u.selectionSet) lead = 'left'
      if (u.docChanged || u.geometryChanged) later()
    },
  }
}
