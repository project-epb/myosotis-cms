import type { CanvasNode } from '@/shared/canvas'
import type { Box, Point } from '@/shared/canvas-lines'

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
