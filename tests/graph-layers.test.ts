import { describe, expect, test } from 'bun:test'
import type { GraphEdge } from '../src/shared/graph'
import { arrange } from '../src/client/ui/graph/layers'
import type { Body } from '../src/client/ui/graph/layout'

/** `lines`: 「b>a」 when b has a as what comes before it, so a belongs above. */
function stand(lines: string[], flip = false) {
  const ids = [...new Set(lines.flatMap(l => l.split('>')))]
  const bodies = ids.map((id): Body => ({ id, depth: 1, x: 0, y: 0, r: 20, half: 40, below: 22 }))
  const edges = lines.map((l): GraphEdge => { const [from, to] = l.split('>'); return { from, to, labels: ['前置'], back: [], above: ['to'] } })
  const routes = arrange(bodies, edges, flip, { x: 0, y: 0 }, 1.5)
  const y = (id: string) => bodies.find(b => b.id === id)!.y
  return { bodies, y, against: edges.filter(e => routes.get(e)!.against).map(e => `${e.from}>${e.to}`), routes, edges }
}
const overlaps = (bodies: Body[]) => bodies.flatMap((a, i) => bodies.slice(i + 1).filter(b => Math.abs(a.x - b.x) < a.half + b.half && Math.abs(a.y - b.y) < 2 * a.r + a.below).map(b => a.id + b.id))

describe('layers', () => {
  test('a page stands below all it comes from, also when one of these is far above', () => {
    const { y, bodies, against } = stand(['b>a', 'c>b', 'd>c', 'd>a', 'd>x'])
    expect(y('a')).toBeLessThan(y('b'))
    expect(y('b')).toBeLessThan(y('c'))
    for (const up of ['a', 'c', 'x']) expect(y(up)).toBeLessThan(y('d'))
    expect(against).toEqual([])
    expect(overlaps(bodies)).toEqual([])
  })
  test('turned over', () => {
    const { y, against } = stand(['b>a', 'c>b'], true)
    expect(y('a')).toBeGreaterThan(y('b'))
    expect(y('b')).toBeGreaterThan(y('c'))
    expect(against).toEqual([])
  })
  test('a circle still gets layers, with one line marked as running against them', () => {
    const { y, bodies, against } = stand(['b>a', 'c>b', 'a>c', 'd>c'])
    expect(against).toHaveLength(1)
    const [from, to] = against[0].split('>')
    expect(y(to)).toBeGreaterThan(y(from))
    expect(bodies.every(b => Number.isFinite(b.x) && Number.isFinite(b.y))).toBe(true)
  })
  test('groups without a line between them do not overlap; every line runs from its page to the other', () => {
    const { bodies, routes, edges } = stand(Array.from({ length: 12 }, (_, i) => `k${i}>p${i}`))
    expect(overlaps(bodies)).toEqual([])
    expect(new Set(bodies.map(b => Math.round(b.y))).size).toBeGreaterThan(2)
    for (const e of edges) {
      const { points } = routes.get(e)!, end = (id: string) => bodies.find(b => b.id === id)!
      expect([points[0].x, points.at(-1)!.x]).toEqual([end(e.from).x, end(e.to).x])
      expect(points[0].y).toBeGreaterThan(points.at(-1)!.y)
    }
  })
})
