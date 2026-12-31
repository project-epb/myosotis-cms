import { blocksOf, edgeOf, lineAt, maxScroll, sourceOf, space, spotOf, textTop, type Driver, type Panes, type Place } from './split-blocks'
import { other, type Side } from './split-walk'

/** The ways that leave all scrolling to the browser: 「按比例」, both the same share of their way down, and 「各滚各的」. */
export function makeLoose(panes: () => Panes, way: 'share' | 'free'): Driver {
  let md = '', lead: Side = 'left', frame = 0
  let opening: Place | null = null
  /** So many times more it goes to where it opens: the editor is still measuring the lines there. */
  let tries = 0
  /** Where a pane was put: finding it there is not the person scrolling. */
  const put: Record<Side, number> = { left: -1, right: -1 }
  const pane = (side: Side) => side === 'left' ? panes().l : panes().r
  const write = (side: Side, top: number) => { const el = pane(side); el.scrollTop = top; put[side] = el.scrollTop }

  const follow = () => {
    if (way === 'free') return
    const a = pane(lead), b = other(lead)
    write(b, maxScroll(a) > 0 ? a.scrollTop / maxScroll(a) * maxScroll(pane(b)) : 0)
  }
  const again = () => {
    const { r, view } = panes()
    if (!view) return
    if (tries) {
      const zero = textTop(panes()), at = opening
      write('left', at ? zero + lineAt(view, at.from).top - at.y : 0)
      // The two begin at the same block, whatever they do after.
      const b = at && blocksOf(r, r.clientHeight).findLast(b => b.from <= at.from)
      if (way === 'free') write('right', b ? b.top - zero - lineAt(view, b.from).top + panes().l.scrollTop : 0)
    }
    follow()
  }
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { again(); if (tries && --tries) later() }) }

  return {
    open(at) { opening = at; tries = 3; lead = 'left'; again(); later() },
    stop() { cancelAnimationFrame(frame); tries = 0 },
    spot: () => spotOf(panes()),
    scrolled(side) {
      if (tries || Math.abs(pane(side).scrollTop - put[side]) < 1) return
      put[side] = -1; lead = side
      follow()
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
