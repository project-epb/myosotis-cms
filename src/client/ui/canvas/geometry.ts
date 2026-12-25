import type { CanvasEdge, CanvasNode, CanvasSide } from '@/shared/canvas'

export interface Point { x: number, y: number }
export interface Box extends Point { width: number, height: number }

/** Cards line up on this grid when moved by hand. */
export const GRID = 10

const centre = (b: Box): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
export const centredOn = (p: Point, size: { width: number, height: number }): Box =>
  ({ x: Math.round((p.x - size.width / 2) / GRID) * GRID, y: Math.round((p.y - size.height / 2) / GRID) * GRID, ...size })
export const boxOf = ({ x, y, width, height }: Box): Box => ({ x, y, width, height })

/** What lies in a group: cards by their centre, other groups only when whole, so two overlapping groups never hold each other. */
export function inside(group: CanvasNode, nodes: CanvasNode[]): string[] {
  const within = (p: Point) => p.x >= group.x && p.x <= group.x + group.width && p.y >= group.y && p.y <= group.y + group.height
  return nodes.filter(n => n.id !== group.id && (n.type === 'group'
    ? within(n) && within({ x: n.x + n.width, y: n.y + n.height }) && n.width * n.height < group.width * group.height
    : within(centre(n)))).map(n => n.id)
}

/** Everything that moves when `ids` are dragged: themselves and what is inside the groups among them, at any depth. */
export function carried(ids: string[], nodes: CanvasNode[]): string[] {
  const byId = new Map(nodes.map(n => [n.id, n])), out = new Set<string>()
  const add = (id: string) => {
    const n = byId.get(id)
    if (!n || out.has(id)) return
    out.add(id)
    if (n.type === 'group') inside(n, nodes).forEach(add)
  }
  ids.forEach(add)
  return [...out]
}

export function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x, height: Math.max(...boxes.map(b => b.y + b.height)) - y }
}

const GAP = 20
/** The place nearest to `box` where it covers nothing in `taken`; looked for in ever wider rings. */
export function freeSpot(box: Box, taken: Box[]): Box {
  const free = (b: Box) => taken.every(t => b.x >= t.x + t.width + GAP || t.x >= b.x + b.width + GAP || b.y >= t.y + t.height + GAP || t.y >= b.y + b.height + GAP)
  for (let ring = 0; ring < 100; ring++) {
    let best: { b: Box, d: number } | null = null
    for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j += Math.abs(i) === ring || !ring ? 1 : 2 * ring) {
      const dx = i * 2 * GAP, dy = j * 2 * GAP, d = Math.hypot(dx, dy), b = { ...box, x: box.x + dx, y: box.y + dy }
      if ((!best || d < best.d) && free(b)) best = { b, d }
    }
    if (best) return best.b
  }
  return box
}

/** The side of `a` that looks at `b`, the longer way round measured by the cards' own size. */
export function facing(a: Box, b: Box): CanvasSide {
  const p = centre(a), q = centre(b), dx = q.x - p.x, dy = q.y - p.y
  return Math.abs(dx) / (a.width + b.width) >= Math.abs(dy) / (a.height + b.height) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top')
}

export interface End extends Point { side: CanvasSide }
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
export function routes(edges: CanvasEdge[], boxes: Map<string, Box>): Map<string, { from: End, to: End }> {
  const sides = edges.flatMap(e => {
    const a = boxes.get(e.fromNode), b = boxes.get(e.toNode)
    return a && b ? [{ e, a, b, from: e.fromSide ?? facing(a, b), to: e.toSide ?? facing(b, a) }] : []
  })
  // Lines overlap only when they use the same sides, whichever way they point.
  const bundles = new Map<string, typeof sides>()
  for (const s of sides) {
    const key = [`${s.e.fromNode} ${s.from}`, `${s.e.toNode} ${s.to}`].sort().join('|')
    bundles.set(key, [...bundles.get(key) ?? [], s])
  }
  const out = new Map<string, { from: End, to: End }>()
  for (const bundle of bundles.values()) bundle.forEach(({ e, a, b, from, to }, i) => {
    const offset = (i - (bundle.length - 1) / 2) * SPREAD
    out.set(e.id, { from: end(a, from, offset), to: end(b, to, offset) })
  })
  return out
}
