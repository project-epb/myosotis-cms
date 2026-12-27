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
/** Steps of untangling one layout may take, about a line looked at each: a fraction of a second. */
const WORK = 2e7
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
function apart(strength = 0.3): Force<Body, undefined> {
  let all: Body[] = []
  const force = () => {
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j]
      const dx = b.x + b.vx! - a.x - a.vx!, dy = b.y + b.vy! + b.below / 2 - a.y - a.vy! - a.below / 2
      const ox = a.half + b.half + GAP - Math.abs(dx), oy = a.r + b.r + (a.below + b.below) / 2 + GAP - Math.abs(dy)
      if (ox <= 0 || oy <= 0) continue
      // A pinned one does not give way, so the other goes all of it.
      const share = a.fx != null || b.fx != null ? strength * 2 : strength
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
 * How badly the lines are tangled: one for each two that cross, two for each that runs over a page. With `a` and `b`,
 * only what these take part in. Plain loops: untangling calls it for every two pages, again and again.
 */
function tangle(bodies: Body[], links: Link[], a?: Body, b?: Body): number {
  let sum = 0
  for (let i = 0; i < links.length; i++) {
    const p = links[i].source, q = links[i].target, dx = q.x - p.x, dy = q.y - p.y
    const mine = !a || p === a || q === a || p === b || q === b
    if (mine) for (let j = a ? 0 : i + 1; j < links.length; j++) {
      const c = links[j].source, d = links[j].target
      if (p === c || p === d || q === c || q === d) continue
      // Two that both take part would count twice.
      if (j < i && (c === a || d === a || c === b || d === b)) continue
      if (dx * (c.y - p.y) > dy * (c.x - p.x) === dx * (d.y - p.y) > dy * (d.x - p.x)) continue
      const ex = d.x - c.x, ey = d.y - c.y
      if (ex * (p.y - c.y) > ey * (p.x - c.x) !== ex * (q.y - c.y) > ey * (q.x - c.x)) sum++
    }
    const len2 = dx * dx + dy * dy || 1
    for (let k = 0, n = mine ? bodies.length : 2; k < n; k++) {
      const c = mine ? bodies[k] : k ? b! : a!
      if (c === p || c === q) continue
      const t = ((c.x - p.x) * dx + (c.y - p.y) * dy) / len2, reach = c.r + 10
      if (t > 0 && t < 1 && (p.x + t * dx - c.x) ** 2 + (p.y + t * dy - c.y) ** 2 < reach * reach) sum += 2
    }
  }
  return sum
}

/**
 * Lets pages change places two by two as long as that untangles lines. One that is pinned, first in the list, stays.
 * Stops where the work would go past `left`, and returns what remains of it.
 */
function swap(bodies: Body[], links: Link[], left: number): number {
  const trade = (a: Body, b: Body) => { [a.x, a.y, b.x, b.y] = [b.x, b.y, a.x, a.y] }
  const degree = new Map(bodies.map(b => [b, links.filter(l => l.source === b || l.target === b).length]))
  for (let better = true, rounds = 3; better && rounds > 0; rounds--) {
    better = false
    for (let i = bodies[0].fx != null ? 1 : 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j]
      left -= (degree.get(a)! + degree.get(b)! + 2) * (links.length + bodies.length)
      if (left < 0) return left
      const before = tangle(bodies, links, a, b)
      if (!before) continue
      trade(a, b)
      if (tangle(bodies, links, a, b) < before) better = true
      else trade(a, b)
    }
  }
  return left
}

/**
 * Finds a place for every body around `origin`, where the first one stays if it is the `centre`. Forces alone stop at the first balance
 * they reach, often a tangled one, so several starts are tried and the least tangled is kept. With `keep`, the only
 * start is where the bodies are now, so that a picture already on screen changes no more than it must.
 * `aspect` is width / height of the space it has to fill.
 */
export function layOut(bodies: Body[], edges: PageGraph['edges'], origin: { x: number, y: number }, aspect: number, { keep = false, centre = true } = {}): Layout {
  const byId = new Map(bodies.map(b => [b.id, b]))
  const links: Link[] = edges.map(e => ({ source: byId.get(e.from)!, target: byId.get(e.to)!, names: +!!e.labels.length + +!!e.back.length }))
  const wide = Math.min(2.2, Math.max(0.8, aspect)) ** 1.5
  // Without a centre nothing holds the groups that no line joins. They are pulled in harder and pushed only by what is
  // near, but not by what is on the same spot: that would throw a group a thousand pixels off, out of everyone's reach.
  const pull = centre ? 0.04 : 0.09, near = centre ? 1 : 40, far = centre ? 1400 : 420
  const simulate = (ticks: number, alpha: number) => forceSimulation<Body>(bodies).stop()
    .alpha(alpha).alphaDecay(1 - 0.001 ** (1 / ticks))
    .force('link', forceLink<Body, Link>(links).distance(l => 84 + l.source.r + l.target.r))
    .force('repel', forceManyBody<Body>().strength(b => -600 - b.r * 14).distanceMin(near).distanceMax(far))
    .force('x', forceX<Body>(origin.x).strength(pull / wide))
    .force('y', forceY<Body>(origin.y).strength(pull * wide))
  if (centre) {
    bodies[0].fx = origin.x
    bodies[0].fy = origin.y
  }

  const starts = keep || bodies.length > 80 ? 1 : bodies.length > 40 ? 2 : 5
  // Untangling grows with the square of the pages times that of the lines and holds up the window meanwhile. It is
  // counted, not timed, so that the same graph looks the same on every machine.
  let work = bodies.length > 80 ? 0 : WORK
  let random = 1, least = Infinity, best: { x: number, y: number }[] = []
  // Not Math.random: the same graph must look the same each time it is opened.
  const next = () => (random = random * 48271 % 2147483647) / 2147483647
  for (let n = 0; n < starts && least && (!n || work > 0); n++) {
    if (n) for (const b of bodies) {
      const angle = next() * 2 * Math.PI, far = 80 + 160 * b.depth * next()
      Object.assign(b, { x: origin.x + Math.cos(angle) * far, y: origin.y + Math.sin(angle) * far, vx: 0, vy: 0 })
    }
    simulate(120, 1).tick(120)
    work = swap(bodies, links, work)
    simulate(60, 0.3).tick(60)
    const tangled = tangle(bodies, links)
    if (tangled < least) { least = tangled; best = bodies.map(({ x, y }) => ({ x, y })) }
  }
  bodies.forEach((b, i) => Object.assign(b, best[i], { vx: 0, vy: 0 }))
  return simulate(TICKS, 0.25).force('clear', clear(links)).force('room', room(links)).force('apart', apart()).tick(TICKS)
}

/** One page on its way: `from` is the page it comes out of, `wait` how many steps it stays there first. */
export interface Flight { body: Body, target: { x: number, y: number }, from?: Body, wait: number }

/** One step (1/60 s) of the bodies springing to their targets and pushing each other aside on the way. False once all rest there. */
export function spring(flights: Flight[], step: number): boolean {
  let moving = false
  const out = flights.filter(f => {
    if (step >= f.wait) return true
    moving = true
    if (f.from) { f.body.x = f.from.x; f.body.y = f.from.y }
    return false
  })
  for (const { body: b, target } of out) {
    b.vx = (b.vx! + (target.x - b.x) * 0.035) * 0.8
    b.vy = (b.vy! + (target.y - b.y) * 0.035) * 0.8
  }
  // Softer than in the layout, or the pages, all in one spot at first, would be thrown about. It fades out: a page
  // with others in its way would never get past them.
  const push = apart(0.06 * Math.max(0, 1 - step / 80))
  push.initialize!(out.map(f => f.body), Math.random)
  push(1)
  for (const { body: b, target } of out) {
    if (b.fx != null) continue
    b.x += b.vx!
    b.y += b.vy!
    if (Math.abs(b.vx!) + Math.abs(b.vy!) + Math.abs(target.x - b.x) + Math.abs(target.y - b.y) > 0.6) moving = true
  }
  return moving
}

/** Where along a line, from circle to circle, its names stand: near the end they are about. Null: no room to show one. */
export interface NameSpots { to: number | null, from: number | null }
const SPOTS = [0.7, 0.6, 0.8, 0.52, 0.88]
const NAME_HEIGHT = 16

/**
 * Gives each name a spot clear of pages and of other names, the lines nearest the centre first. Where there is
 * none the name goes without; with `over`, up to a quarter of it may lie over a page, but never over another name.
 */
export function placeNames(bodies: Body[], edges: PageGraph['edges'], width: (names: string[]) => number, { scale = 1, over = false } = {}): Map<PageGraph['edges'][number], NameSpots> {
  const byId = new Map(bodies.map(b => [b.id, b]))
  const taken = bodies.flatMap(b => [
    { x: b.x, y: b.y, w: b.r, h: b.r },
    { x: b.x, y: b.y + b.r + b.below / 2, w: b.half, h: b.below / 2 },
  ])
  const placed: typeof taken = []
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
        const covered = (list: typeof taken) => list.reduce((sum, t) => sum + Math.max(0, t.w + w - Math.abs(t.x - x)) * Math.max(0, t.h + h - Math.abs(t.y - y)), 0)
        if (covered(placed)) continue
        const hidden = covered(taken)
        if (hidden < best.hidden) best = { k, x, y, hidden }
        if (!hidden) break
      }
      if (best.hidden > (over ? w * h : 0)) return null
      placed.push({ x: best.x, y: best.y, w, h })
      return best.k
    }
    return [e, { to: spot(e.labels, true), from: spot(e.back, false) }]
  }))
}
