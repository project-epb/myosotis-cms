import { forceLink, forceManyBody, forceSimulation, forceX, forceY, type Force, type Simulation, type SimulationNodeDatum } from 'd3-force'
import type { PageGraph } from '@/shared/graph'

/** A node as the layout sees it: a circle at (x, y) with its title below. */
export interface Body extends SimulationNodeDatum {
  id: string, depth: number, x: number, y: number
  /** Radius of the circle. */
  r: number
  /** Half the width it takes, and how far it reaches below the circle: the title counts, so titles do not overlap. */
  half: number, below: number
}
export type Layout = Simulation<Body, undefined>

const TICKS = 240
const GAP = 14

/** Keeps the ends of a line far enough apart for the names on it, past the title below the upper one. */
function room(links: Link[]): Force<Body, undefined> {
  return () => {
    for (const { source: a, target: b, names } of links) {
      const dx = b.x + b.vx! - a.x - a.vx!, dy = b.y + b.vy! - a.y - a.vy!, d = Math.hypot(dx, dy) || 1
      const lack = a.r + b.r + 18 + names * 28 + (dy > 0 ? a : b).below * Math.abs(dy) / d - d
      if (lack <= 0) continue
      const x = dx / d * lack * 0.25, y = dy / d * lack * 0.25
      a.vx! -= x; a.vy! -= y; b.vx! += x; b.vy! += y
    }
  }
}

/** Pushes overlapping boxes apart along the shorter way out. Not scaled by alpha: what overlaps at the end must still part. */
function apart(): Force<Body, undefined> {
  let all: Body[] = []
  const force = () => {
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j]
      const dx = b.x + b.vx! - a.x - a.vx!, dy = b.y + b.vy! + b.below / 2 - a.y - a.vy! - a.below / 2
      const ox = a.half + b.half + GAP - Math.abs(dx), oy = a.r + b.r + (a.below + b.below) / 2 + GAP - Math.abs(dy)
      if (ox <= 0 || oy <= 0) continue
      // A pinned one does not give way, so the other goes all of it.
      const share = a.fx != null || b.fx != null ? 0.6 : 0.3
      if (ox < oy) { const p = Math.sign(dx || 1) * ox * share; a.vx! -= p; b.vx! += p }
      else { const p = Math.sign(dy || 1) * oy * share; a.vy! -= p; b.vy! += p }
    }
  }
  force.initialize = (n: Body[]) => { all = n }
  return force
}

interface Link { source: Body, target: Body, /** Ends with a name, which needs length to stand on. */ names: number }

/** Eases bodies off the lines between others, so a line does not seem to end at a page it only passes. */
function clear(links: Link[]): Force<Body, undefined> {
  let all: Body[] = []
  const force = (alpha: number) => {
    for (const { source: a, target: b } of links) {
      const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
      if (!len2) continue
      for (const c of all) {
        if (c === a || c === b || c.fx != null) continue
        const y = c.y + c.below / 2
        const t = ((c.x - a.x) * dx + (y - a.y) * dy) / len2
        if (t <= 0 || t >= 1) continue
        const px = c.x - a.x - t * dx, py = y - a.y - t * dy, d = Math.hypot(px, py) || 1, want = c.r + 16
        if (d >= want) continue
        const push = (want - d) / d * Math.max(alpha, 0.1) * 0.5
        c.vx! += px * push
        c.vy! += py * push
      }
    }
  }
  force.initialize = (n: Body[]) => { all = n }
  return force
}

/**
 * Finds a place for every body around `origin`, where the centre stays. Done at once, not over time: the picture
 * then moves straight to where it ends up. `aspect` is width / height of the space it has to fill.
 */
export function layOut(bodies: Body[], edges: PageGraph['edges'], origin: { x: number, y: number }, aspect: number): Layout {
  const byId = new Map(bodies.map(b => [b.id, b]))
  const links: Link[] = edges.map(e => ({ source: byId.get(e.from)!, target: byId.get(e.to)!, names: +!!e.labels.length + +!!e.back.length }))
  const wide = Math.min(2.2, Math.max(0.6, aspect)) ** 1.5
  const sim = forceSimulation<Body>(bodies).stop()
    .alphaDecay(1 - 0.001 ** (1 / TICKS))
    .force('link', forceLink<Body, Link>(links).distance(l => 84 + l.source.r + l.target.r))
    .force('repel', forceManyBody<Body>().strength(b => -420 - b.r * 14).distanceMax(900))
    .force('x', forceX<Body>(origin.x).strength(0.06 / wide))
    .force('y', forceY<Body>(origin.y).strength(0.06 * wide))
    .force('clear', clear(links))
    .force('room', room(links))
    .force('apart', apart())
  const centre = bodies[0]
  centre.fx = origin.x
  centre.fy = origin.y
  return sim.tick(TICKS)
}

/** Where along a line, from circle to circle, its names stand: near the end they are about. Null: no room to show one. */
export interface NameSpots { to: number | null, from: number | null }
const SPOTS = [0.7, 0.6, 0.8, 0.52, 0.88]
const NAME_HEIGHT = 16

/**
 * Gives each name a spot clear of pages and of other names, the lines nearest the centre first. Where there is
 * none, `must` takes the one that hides the least; otherwise the name goes without.
 */
export function placeNames(bodies: Body[], edges: PageGraph['edges'], width: (names: string[]) => number, { scale = 1, must = false } = {}): Map<PageGraph['edges'][number], NameSpots> {
  const byId = new Map(bodies.map(b => [b.id, b]))
  const taken = bodies.flatMap(b => [
    { x: b.x, y: b.y, w: b.r, h: b.r },
    { x: b.x, y: b.y + b.r + b.below / 2, w: b.half, h: b.below / 2 },
  ])
  const near = (e: PageGraph['edges'][number]) => byId.get(e.from)!.depth + byId.get(e.to)!.depth
  return new Map([...edges].sort((a, b) => near(a) - near(b)).map(e => {
    const a = byId.get(e.from)!, b = byId.get(e.to)!
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const spot = (names: string[], far: boolean) => {
      if (!names.length) return null
      const w = width(names) * scale / 2, h = NAME_HEIGHT * scale / 2
      let best = { k: 0, x: 0, y: 0, hidden: Infinity }
      for (const s of SPOTS) {
        const k = far ? s : 1 - s, d = (a.r + (len - a.r - b.r) * k) / len
        const x = a.x + (b.x - a.x) * d, y = a.y + (b.y - a.y) * d
        const hidden = taken.reduce((sum, t) => sum + Math.max(0, t.w + w - Math.abs(t.x - x)) * Math.max(0, t.h + h - Math.abs(t.y - y)), 0)
        if (hidden < best.hidden) best = { k, x, y, hidden }
        if (!hidden) break
      }
      if (best.hidden && !must) return null
      taken.push({ x: best.x, y: best.y, w, h })
      return best.k
    }
    return [e, { to: spot(e.labels, true), from: spot(e.back, false) }]
  }))
}
