import { graphlib, layout } from '@dagrejs/dagre'
import type { GraphEdge } from '@/shared/graph'
import type { Body } from './layout'

/** How a line runs between two layers, from its `from` to its `to`, clear of the pages it passes. */
export interface Route {
  points: { x: number, y: number }[]
  /** It points against the layers, as one line of every circle must. */
  against: boolean
}

const BETWEEN = 30, GAP = 64

/**
 * Stands the bodies in layers around `origin`, the pages the property points at above the ones that have it, or below
 * with `flip`. Groups with no line between them are laid out one by one and set in rows: dagre itself puts all of them
 * side by side, in one long strip. `aspect` is width / height of the space to fill.
 */
export function arrange(bodies: Body[], edges: GraphEdge[], flip: boolean, origin: { x: number, y: number }, aspect: number): Map<GraphEdge, Route> {
  const lines = edges.filter(e => e.above)
  const byId = new Map(bodies.map(b => [b.id, b]))
  const upper = (e: GraphEdge) => (e.above![0] === 'from') !== flip ? 'from' : 'to'

  const whole = new graphlib.Graph()
  for (const b of bodies) whole.setNode(b.id)
  for (const e of lines) whole.setEdge(e.from, e.to)
  const groups = graphlib.alg.components(whole).map(ids => {
    const mine = new Set(ids)
    const g = new graphlib.Graph()
    g.setGraph({ nodesep: BETWEEN, edgesep: 24, ranksep: 58, acyclicer: 'greedy' })
    g.setDefaultEdgeLabel(() => ({}))
    // In the order given, not the one the search found them in: the order of the collection decides among equals.
    for (const b of bodies) if (mine.has(b.id)) g.setNode(b.id, { width: b.half * 2, height: b.r * 2 + b.below })
    for (const e of lines) if (mine.has(e.from)) g.setEdge(e[upper(e)], upper(e) === 'from' ? e.to : e.from)
    layout(g)
    const { width = 0, height = 0 } = g.graph() as { width?: number, height?: number }
    return { g, mine, width, height }
  }).sort((a, b) => b.mine.size - a.mine.size)

  const wide = Math.max(...groups.map(g => g.width), Math.sqrt(groups.reduce((sum, g) => sum + (g.width + GAP) * (g.height + GAP), 0) * Math.min(2.2, Math.max(0.6, aspect))))
  const rows: { groups: typeof groups, width: number, height: number }[] = []
  for (const g of groups) {
    const row = rows.at(-1)
    if (row && row.width + GAP + g.width <= wide) { row.groups.push(g); row.width += GAP + g.width; row.height = Math.max(row.height, g.height) }
    else rows.push({ groups: [g], width: g.width, height: g.height })
  }

  const routes = new Map<GraphEdge, Route>()
  let top = origin.y - (rows.reduce((sum, r) => sum + r.height + GAP, 0) - GAP) / 2
  for (const row of rows) {
    let left = origin.x - row.width / 2
    for (const { g, mine, width } of row.groups) {
      for (const id of mine) {
        const b = byId.get(id)!, at = g.node(id)
        b.x = left + at.x
        b.y = top + at.y - b.below / 2
      }
      for (const e of lines) {
        if (!mine.has(e.from)) continue
        const down = upper(e) === 'from', a = byId.get(down ? e.from : e.to)!, z = byId.get(down ? e.to : e.from)!
        // Of the points dagre gives, only those in the layers it passes; the ones between two layers are its room for a label.
        const between = g.edge(a.id, z.id).points.slice(1, -1).filter((_: unknown, i: number) => i % 2).map((p: { x: number, y: number }) => ({ x: left + p.x, y: top + p.y }))
        const against = a.y > z.y
        // From below the title of the page above to the circle of the one below. In a circle these are the other way round.
        const foot = (b: Body) => ({ x: b.x, y: b.y + b.r + b.below + 2 }), head = (b: Body) => ({ x: b.x, y: b.y - b.r - 3 })
        const points = against ? [head(a), ...between, foot(z)] : [foot(a), ...between, head(z)]
        routes.set(e, { points: down ? points : points.reverse(), against: against || e.above!.length > 1 })
      }
      left += width + GAP
    }
    top += row.height + GAP
  }
  return routes
}
