import type { CanvasEdge, CanvasEnd, CanvasSide } from './canvas'

// Where the lines of a canvas run, the same in the editor and in the static drawing of the public site.

export interface Point { x: number, y: number }
export interface Box extends Point { width: number, height: number }
export interface End extends Point { side: CanvasSide }
export interface Route { from: End, to: End }

const OUT: Record<CanvasSide, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }
const off = (e: End, d: number): Point => ({ x: e.x + OUT[e.side].x * d, y: e.y + OUT[e.side].y * d })
const centre = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

/** The side of `a` that looks at `b`, the longer way round measured by the cards' own size. */
export function facing(a: Box, b: Box): CanvasSide {
  const p = centre(a), q = centre(b), dx = q.x - p.x, dy = q.y - p.y
  return Math.abs(dx) / (a.width + b.width) >= Math.abs(dy) / (a.height + b.height) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top')
}

/** Distance between two lines that join the same two cards. */
const SPREAD = 28

function end(b: Box, side: CanvasSide, offset: number): End {
  const flat = side === 'top' || side === 'bottom'
  // Kept off the corners, however many lines there are.
  const reach = Math.max(0, (flat ? b.width : b.height) / 2 - 8), d = Math.max(-reach, Math.min(reach, offset)), c = centre(b)
  return flat ? { side, x: c.x + d, y: side === 'top' ? b.y : b.y + b.height } : { side, x: side === 'left' ? b.x : b.x + b.width, y: c.y + d }
}

/**
 * Where each line starts and ends. A side it does not name is the one looking at the other card, and lines
 * joining the same two cards lie beside each other. A line to a card that is not there has no place.
 */
export function routes(edges: CanvasEdge[], boxes: Map<string, Box>): Map<string, Route> {
  const sides = edges.flatMap(e => {
    const a = boxes.get(e.fromNode), b = boxes.get(e.toNode)
    // From a card to itself: around its corner.
    return a && b ? [{ e, a, b, from: e.fromSide ?? facing(a, b), to: e.toSide ?? (a === b ? 'bottom' : facing(b, a)) }] : []
  })
  // Lines overlap only when they use the same sides, whichever way they point.
  const bundles = new Map<string, typeof sides>()
  for (const s of sides) {
    const key = [`${s.e.fromNode} ${s.from}`, `${s.e.toNode} ${s.to}`].sort().join('|')
    bundles.set(key, [...bundles.get(key) ?? [], s])
  }
  const out = new Map<string, Route>()
  for (const bundle of bundles.values()) bundle.forEach(({ e, a, b, from, to }, i) => {
    const offset = (i - (bundle.length - 1) / 2) * SPREAD
    out.set(e.id, { from: end(a, from, offset), to: end(b, to, offset) })
  })
  return out
}

/** How far from the card the line itself stops, for the arrowhead or the pin that covers the rest. */
const GAP = 7, PIN = 4
/** An arrowhead with its tip at the origin, pointing right. */
export const ARROW = 'M0 0L-10 -5L-7.5 0L-10 5Z'
/** An end as drawn: a pin around the point, or ARROW put there and turned by `angle`. */
export interface Mark extends Point { kind: CanvasEnd, angle: number }

const round = (n: number) => Math.round(n * 10) / 10
const rounded = ({ x, y }: Point): Point => ({ x: round(x), y: round(y) })

/** A line as drawn: its path, the points along it (`at`, 0 to 1), and what marks its two ends. */
export function lineShape(item: Pick<CanvasEdge, 'fromEnd' | 'toEnd'>, { from, to }: Route): { path: string, at: (t: number) => Point, marks: [Mark, Mark] } {
  const kinds: [CanvasEnd, CanvasEnd] = [item.fromEnd ?? 'none', item.toEnd ?? 'arrow']
  const mark = (e: End, kind: CanvasEnd): Mark => ({ kind, ...rounded(off(e, kind === 'none' ? PIN : 1)), angle: { right: 180, left: 0, top: 90, bottom: 270 }[e.side] })
  const [a, b] = [from, to].map((e, i) => rounded(off(e, kinds[i] === 'arrow' ? GAP : PIN)))
  // Even between sides that look the same way the line leaves its card before it turns.
  const bend = Math.min(200, Math.max(30, Math.hypot(to.x - from.x, to.y - from.y) / 2))
  const c = rounded(off(from, bend)), d = rounded(off(to, bend))
  return {
    path: `M${a.x},${a.y}C${c.x},${c.y} ${d.x},${d.y} ${b.x},${b.y}`,
    at: t => {
      const u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
      return rounded({ x: a.x * w[0] + c.x * w[1] + d.x * w[2] + b.x * w[3], y: a.y * w[0] + c.y * w[1] + d.y * w[2] + b.y * w[3] })
    },
    marks: [mark(from, kinds[0]), mark(to, kinds[1])],
  }
}
