import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  BaseEdge, EdgeLabelRenderer, Handle, Position, ReactFlow, ReactFlowProvider, getViewportForBounds, useOnViewportChange, useReactFlow, useViewportStore,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react'
import './graph.css'
import { X } from 'lucide-react'
import { isImageRef } from '@/shared/model'
import type { GraphEdge, GraphNode, PageGraph } from '@/shared/graph'
import { IconImage, NodeIcon, ModelSuffix } from '../doc/PageMedia'
import { usePageLink } from '../peek'
import { PANEL, ViewBar } from '../flow/ViewBar'
import { useWheel } from '../flow/wheel'
import { Button, IconButton, cx, useMediaQuery } from '../primitives'
import { layOut, placeNames, spring, type Body, type Flight, type Layout, type NameSpots } from './layout'
import type { Route } from './layers'

// The hues of the select options (styles.css), neighbours in this order told apart easily.
const HUES = ['#4f7fb0', '#d0813a', '#5f9361', '#8a67b0', '#c0698f', '#c9a227', '#c25a4a', '#9a6b4a']
/** By depth. The members of a collection are all alike, and the pages outside it stand back. */
const RADIUS = [34, 22, 18, 16], TITLE = [16, 13, 12.5, 12]
const MEMBER_RADIUS = [0, 22, 14], MEMBER_TITLE = [0, 13, 11.5]
const TITLE_MAX = 132
/** How long the view takes to follow when the graph changes, and the most steps (1/60 s) until the last page comes out. */
const VIEW_MS = 620, LAST_OUT = 48
/** Zoom from which the names on the lines can be read, and from which those with no room of their own show as well (graph.css). */
const NAMES_ZOOM = 0.8, ALL_NAMES_ZOOM = 1.3
const NAME_SIZE = 11
const ZOOM = [0.2, 2.5] as const
/** How much the names around a picked page grow at a zoom that would make them too small (graph.css reads it as --grow). */
const nameScale = (zoom: number) => Math.min(1.8, Math.max(1, 1 / zoom))
/** Height the card of the picked page takes at the bottom. */
const CARD = 170

type PageNode = Node<{ page: GraphNode, r: number, title: number, outside: boolean, hue: string | null, dim: boolean, picked: boolean }, 'page'>
/** A route between layers, laid out for a line whose ends are at `from` and `to`. */
type Way = Route & Record<'from' | 'to', { x: number, y: number }>
/** `aside`: not one of the lines that made the layers. */
type LineEdge = Edge<{ edge: GraphEdge, dim: boolean, lit: boolean, outer: boolean, aside: boolean, from: number, to: number, spots?: NameSpots, route?: Way }, 'line'>

const ruler = document.createElement('canvas').getContext('2d')!
function textWidth(text: string, size: number, max: number) {
  ruler.font = `600 ${size}px ${getComputedStyle(document.body).fontFamily}`
  return Math.min(max, ruler.measureText(text).width)
}
const nameWidth = (names: string[]) => textWidth(names.join('、'), NAME_SIZE, NAME_SIZE * 11) + NAME_SIZE

/** The view that shows all of `bodies` in `el`, above `bottom` pixels kept free. */
function viewOf(bodies: Body[], el: HTMLElement, bottom: number, maxZoom: number) {
  const left = Math.min(...bodies.map(b => b.x - b.half)), right = Math.max(...bodies.map(b => b.x + b.half))
  const top = Math.min(...bodies.map(b => b.y - b.r)), low = Math.max(...bodies.map(b => b.y + b.r + b.below))
  return getViewportForBounds({ x: left, y: top, width: right - left, height: low - top }, el.clientWidth, el.clientHeight, 0.2, maxZoom,
    { top: '44px', bottom: `${bottom}px`, left: '20px', right: '20px' })
}

interface Props {
  graph: PageGraph
  /** Stands the pages in layers by the property the graph was asked `by`; the others hang together like a net. */
  arrange?: typeof import('./layers').arrange
  /** In layers: what the property points at goes below. */
  flip?: boolean
  onCentre: (id: string) => void
}

export default function RelationGraph(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
}

function Canvas({ graph, arrange, flip = false, onCentre }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const flow = useReactFlow()
  const pageLink = usePageLink()
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')
  // On a touch screen a finger that lands on a page must pan and pinch as well, which dragging pages would take over.
  const touch = useMediaQuery('(pointer: coarse)')
  useWheel(box, true, ...ZOOM)
  const [picked, setPicked] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const focus = picked ?? hovered
  const [at, setAt] = useState<ReadonlyMap<string, { x: number, y: number }>>(new Map())
  const shown = useRef(at)
  shown.current = at
  const bodies = useRef<Body[]>([])
  /** The forces at work; null in layers, where every page has its place. */
  const layout = useRef<Layout>(null)
  const [routes, setRoutes] = useState<ReadonlyMap<GraphEdge, Way>>(new Map())
  const zoomPicked = useRef(1)
  const [spots, setSpots] = useState<ReturnType<typeof placeNames>>(new Map())
  const frame = useRef(0)
  const inLayers = useRef(false)
  // Kept while the reader walks from page to page, so a collection does not change its colour under them.
  const hues = useRef(new Map<string, string>())
  const collections = useMemo(() => {
    const list = new Map(graph.nodes.flatMap(n => n.collection ? [[n.collection.id, n.collection.title] as const] : []))
    for (const id of list.keys()) if (!hues.current.has(id)) hues.current.set(id, HUES[hues.current.size % HUES.length])
    return [...list]
  }, [graph])

  /** Shows all of it, or, when that would be too small to read, what fits around the centre, or else the middle, or below the top of the layers. */
  const fit = useCallback(({ whole = false, duration = 0 } = {}) => {
    const el = box.current!
    const view = viewOf(bodies.current, el, 36, 1.25)
    const least = graph.collection ? 0.5 : 0.72
    if (whole || view.zoom >= least) return void flow.setViewport(view, { duration })
    const all = bodies.current, mean = (k: 'x' | 'y') => all.reduce((sum, b) => sum + b[k], 0) / all.length
    const top = all.reduce((a, b) => b.y < a.y - 1 ? b : a)
    const mid = arrange ? { x: top.x, y: top.y + el.clientHeight / 2 / least - 100 } : graph.collection ? { x: mean('x'), y: mean('y') } : all[0]
    void flow.setViewport({ x: el.clientWidth / 2 - mid.x * least, y: el.clientHeight / 2 - mid.y * least, zoom: least }, { duration })
  }, [flow, graph, arrange])

  useLayoutEffect(() => {
    const before = shown.current
    const stay = graph.nodes.flatMap(n => before.get(n.id) ?? []), mean = (k: 'x' | 'y') => stay.reduce((sum, p) => sum + p[k], 0) / (stay.length || 1)
    const origin = graph.collection ? { x: mean('x'), y: mean('y') } : before.get(graph.nodes[0].id) ?? { x: 0, y: 0 }
    // Whatever is new starts from a page it is linked to, nearer the centre: the picture grows out of what is there.
    const start = new Map<string, { x: number, y: number }>()
    const next = new Map<string, string[]>()
    for (const e of graph.edges) { next.set(e.from, [...next.get(e.from) ?? [], e.to]); next.set(e.to, [...next.get(e.to) ?? [], e.from]) }
    for (const n of graph.nodes) start.set(n.id, before.get(n.id) ?? start.get(next.get(n.id)?.find(id => start.has(id)) ?? '') ?? origin)
    // Layers leave the pages nowhere near where the net would have them, so the net starts afresh after them.
    const keep = before.size > 0 && !arrange && !inLayers.current
    inLayers.current = !!arrange
    const all: Body[] = graph.nodes.map((n, i) => {
      const { r, title } = sizeOf(graph, n), old = keep && before.get(n.id)
      // Left out, d3 spreads the new ones itself; all on one point they would have nowhere to go.
      const spot = old || { x: origin.x + 60 * Math.sqrt(i) * Math.cos(i * 2.4), y: origin.y + 60 * Math.sqrt(i) * Math.sin(i * 2.4) }
      return { id: n.id, depth: n.depth, r, half: Math.max(r, textWidth(n.title || '未命名', title, TITLE_MAX) / 2), below: title * 1.4 + (n.depth ? 5 : 10), ...spot }
    })
    const el = box.current!, aspect = el.clientWidth / el.clientHeight
    bodies.current = all
    const place = () => setAt(new Map(all.map(b => [b.id, { x: b.x, y: b.y }])))
    const sim = arrange ? null : layOut(all, graph.edges, origin, aspect, { keep, centre: !graph.collection })
    layout.current = sim
    if (arrange) {
      const ways = arrange(all, graph.edges, flip, origin, aspect), byId = new Map(all.map(({ id, x, y }) => [id, { x, y }]))
      setRoutes(new Map([...ways].map(([e, way]) => [e, { ...way, from: byId.get(e.from)!, to: byId.get(e.to)! }])))
      setSpots(new Map())
    } else {
      const settle = () => setSpots(placeNames(all, graph.edges, nameWidth))
      settle()
      setRoutes(new Map())
      sim!.on('tick', place).on('end', settle)
    }
    setPicked(null)
    setHovered(null)
    fit({ duration: before.size && !still ? VIEW_MS : 0 })
    if (still) { place(); return () => { sim?.stop() } }

    // The layout is known by now. The pages come out of the ones they are linked to, one after another, and spring to it.
    const moving = new Map(all.map(b => [b.id, { ...b, ...start.get(b.id)!, vx: 0, vy: 0 }]))
    const fresh = all.filter(b => !before.has(b.id))
    const gap = Math.min(3, LAST_OUT / fresh.length)
    const flights: Flight[] = all.map(b => ({
      body: moving.get(b.id)!, target: { x: b.x, y: b.y }, wait: before.has(b.id) ? 0 : fresh.indexOf(b) * gap,
      from: moving.get(graph.nodes.find(n => n.depth < b.depth && next.get(b.id)?.includes(n.id))?.id ?? ''),
    }))
    el.toggleAttribute('data-unfolding', true)
    const done = () => { cancelAnimationFrame(frame.current); el.toggleAttribute('data-unfolding', false) }
    const t0 = performance.now()
    let step = 0
    const show = () => {
      // In real time also where the screen is slower or faster than 60 Hz; a tab left in the background does not catch up.
      const due = Math.min(step + 6, (performance.now() - t0) / 1000 * 60)
      let busy = true
      while (busy && step < due) busy = spring(flights, step++)
      if (!busy || step > 300) { done(); return place() }
      setAt(new Map(flights.map(({ body: b }) => [b.id, { x: b.x, y: b.y }])))
      frame.current = requestAnimationFrame(show)
    }
    show()
    return () => { done(); sim?.stop() }
  }, [graph, arrange, flip, still, fit])

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicked(null) }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])

  const around = useMemo(() => focus ? new Set([focus, ...graph.edges.flatMap(e => e.from === focus ? [e.to] : e.to === focus ? [e.from] : [])]) : null, [graph, focus])
  const data = useMemo(() => new Map(graph.nodes.map(n => {
    const hue = hues.current.get(n.collection?.id ?? n.id) ?? null
    return [n.id, { page: n, ...sizeOf(graph, n), outside: !!graph.collection && n.depth > 1, hue, dim: !!around && !around.has(n.id), picked: n.id === picked }]
  })), [graph, around, picked])
  const nodes: PageNode[] = graph.nodes.flatMap(({ id }) => {
    const p = at.get(id), d = data.get(id)!
    if (!p) return []
    const size = { width: d.r * 2, height: d.r * 2 }
    return [{ id, type: 'page' as const, position: { x: p.x - d.r, y: p.y - d.r }, data: d, ...size, measured: size, zIndex: d.picked ? 2 : d.dim ? 0 : 1 }]
  })
  // With one picked or under the pointer, only its own names show, larger when zoomed out: they get spots of their own.
  const litSpots = useMemo(() => focus && around ? placeNames(
    bodies.current.filter(b => around.has(b.id)), graph.edges.filter(e => e.from === focus || e.to === focus), nameWidth,
    { scale: nameScale(picked ? zoomPicked.current : flow.getZoom()), over: true },
  ) : null, [graph, picked, focus, around, flow])
  const edges: LineEdge[] = useMemo(() => graph.edges.map(e => {
    const lit = !!focus && (e.from === focus || e.to === focus)
    const from = data.get(e.from)!, to = data.get(e.to)!, route = routes.get(e)
    // Which end stands above already says what the property would. Only a line that runs against that needs the words.
    const by = route && !route.against ? graph.collection?.properties.find(p => p.id === graph.collection!.by)?.name : undefined
    const edge = by ? { ...e, labels: e.labels.filter(l => l !== by), back: e.back.filter(l => l !== by) } : e
    const outer = graph.collection ? from.outside || to.outside : from.page.depth > 0 && to.page.depth > 0
    return { id: `${e.from}-${e.to}`, type: 'line' as const, source: e.from, target: e.to, data: { edge, lit, dim: !!focus && !lit, outer, aside: routes.size > 0 && !route, from: from.r, to: to.r, spots: litSpots?.get(e) ?? spots.get(e), route } }
  }), [graph, focus, data, spots, litSpots, routes])

  const drag = (n: PageNode, phase: 'start' | 'move' | 'end') => {
    const sim = layout.current!
    const b = sim.nodes().find(x => x.id === n.id)!
    if (phase === 'start') { cancelAnimationFrame(frame.current); box.current!.toggleAttribute('data-unfolding', false); if (!still) sim.alphaDecay(0.07).alphaTarget(0.18).restart() }
    b.fx = n.position.x + b.r
    b.fy = n.position.y + b.r
    if (still) { b.x = b.fx; b.y = b.fy; setAt(m => new Map(m).set(b.id, { x: b.x, y: b.y })) }
    if (phase !== 'end') return
    if (still) setSpots(placeNames(sim.nodes(), graph.edges, nameWidth))
    else sim.alphaTarget(0)
  }

  // A page opening beside the graph narrows it: the picked one, or else the middle, stays in sight.
  const width = useViewportStore(s => s.width), was = useRef(0)
  useEffect(() => {
    const before = was.current
    was.current = width
    if (!before || !width || before === width) return
    const v = flow.getViewport(), b = picked && bodies.current.find(b => b.id === picked)
    void flow.setViewport({ ...v, x: b ? width / 2 - b.x * v.zoom : v.x + (width - before) / 2 }, { duration: still ? 0 : 250 })
  }, [width])

  const pick = (n: PageNode) => {
    if (picked === n.id) return setPicked(null)
    const el = box.current!, now = flow.getViewport()
    const near = new Set([n.id, ...graph.edges.flatMap(e => e.from === n.id ? [e.to] : e.to === n.id ? [e.from] : [])])
    const group = bodies.current.filter(b => near.has(b.id))
    const inSight = group.every(b => {
      const x = now.x + b.x * now.zoom, y = now.y + b.y * now.zoom
      return x > 0 && x < el.clientWidth && y > 0 && y < el.clientHeight - CARD
    })
    // Moves only when needed: names too small to read, or a neighbour out of sight or under the card.
    let to = now
    if (!inSight || now.zoom < NAMES_ZOOM) {
      const all = viewOf(group, el, CARD, Math.max(1, now.zoom))
      const under = now.y + (n.position.y + n.data.r * 2 + 24) * now.zoom - (el.clientHeight - CARD)
      // Too many to show at a size like this one: at least the picked page itself is clear of the card.
      to = all.zoom > now.zoom * 0.8 ? all : under > 0 ? { ...now, y: now.y - under } : now
    }
    if (to !== now) void flow.setViewport(to, { duration: still ? 0 : 350 })
    zoomPicked.current = to.zoom
    setPicked(n.id)
  }

  const page = picked ? graph.nodes.find(n => n.id === picked) : undefined
  return (
    <div ref={box} className="myo-graph absolute inset-0">
      <ReactFlow<PageNode, LineEdge>
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onNodeClick={(_, n) => pick(n)} onNodeMouseEnter={touch ? undefined : (_, n) => setHovered(n.id)} onNodeMouseLeave={() => setHovered(null)} onPaneClick={() => setPicked(null)}
        onNodeDragStart={(_, n) => drag(n, 'start')} onNodeDrag={(_, n) => drag(n, 'move')} onNodeDragStop={(_, n) => drag(n, 'end')}
        nodesDraggable={!touch && !arrange} nodeDragThreshold={6} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
        zoomOnDoubleClick={false} deleteKeyCode={null} selectionKeyCode={null} minZoom={ZOOM[0]} maxZoom={ZOOM[1]}
      >
        <ZoomLevel box={box} />
      </ReactFlow>
      {/* A collection's own name is above the picture already. */}
      {collections.length > (graph.collection ? 1 : 0) && (
        <ul className="absolute top-3 left-2.5 sm:left-4 max-w-[calc(100%-5.5rem)] sm:max-w-[calc(100%-9rem)] flex flex-wrap gap-x-3.5 gap-y-1 px-1.5 py-1 rounded-md bg-paper/90 text-xs text-muted pointer-events-none">
          {collections.map(([id, title]) => (
            <li key={id} className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: hues.current.get(id) }} />{title || '未命名'}</li>
          ))}
        </ul>
      )}
      <ViewBar onFit={() => fit({ whole: true, duration: still ? 0 : 400 })} />
      {page && (
        <div key={page.id} className={cx(PANEL, 'absolute z-10 inset-x-3 bottom-7 mx-auto w-fit min-w-64 max-w-[min(24rem,100%-1.5rem)] p-3 motion-safe:animate-sheet-in')}>
          <div className="flex items-center gap-2 pr-6">
            <NodeIcon node={page} size={18} />
            <span className="min-w-0 flex font-medium text-[15px]"><span className="truncate">{page.title || '未命名'}</span><ModelSuffix node={page} /></span>
          </div>
          <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={() => setPicked(null)} className="absolute top-2 right-2"><X size={14} /></IconButton>
          <div className="mt-2.5 flex gap-2">
            <Link {...pageLink(page.id)} className="inline-flex items-center h-8 px-3 rounded-md text-sm bg-accent text-surface hover:opacity-90">打开</Link>
            {page.depth > 0 && <Button variant="outline" onClick={() => onCentre(page.id)}>以它为中心</Button>}
          </div>
        </div>
      )}
    </div>
  )
}

const sizeOf = (graph: PageGraph, { depth }: GraphNode) => graph.collection ? { r: MEMBER_RADIUS[depth], title: MEMBER_TITLE[depth] } : { r: RADIUS[depth], title: TITLE[depth] }

/** A route goes straight up and down at each of its points, so it meets pages from above and below. */
function pathOf(points: { x: number, y: number }[], route: boolean) {
  return `M${points[0].x} ${points[0].y}` + points.slice(1).map((b, i) => {
    const mid = (points[i].y + b.y) / 2
    return route ? `C${points[i].x} ${mid} ${b.x} ${mid} ${b.x} ${b.y}` : `L${b.x} ${b.y}`
  }).join('')
}

/** The point at `share` of the way, on the curve that pathOf draws. */
function along(points: { x: number, y: number }[], share: number, route: boolean) {
  const at = share * (points.length - 1), i = Math.min(Math.floor(at), points.length - 2), k = at - i
  const a = points[i], b = points[i + 1]
  return { x: a.x + (b.x - a.x) * (route ? k * k * (3 - 2 * k) : k), y: a.y + (b.y - a.y) * (route ? 1.5 * k * (1 - k) + k ** 3 : k) }
}

/** Tells the stylesheet the zoom: what can be read at it is shown, without rendering the nodes again. */
function ZoomLevel({ box }: { box: React.RefObject<HTMLDivElement | null> }) {
  const flow = useReactFlow()
  const set = useCallback((zoom: number) => {
    box.current?.style.setProperty('--grow', String(nameScale(zoom)))
    box.current?.toggleAttribute('data-near', zoom >= NAMES_ZOOM)
    box.current?.toggleAttribute('data-close', zoom >= ALL_NAMES_ZOOM)
  }, [box])
  useEffect(() => set(flow.getZoom()), [flow, set])
  useOnViewportChange({ onChange: v => set(v.zoom) })
  return null
}

const PageCircle = memo(function PageCircle({ data: { page, r, title, outside, hue, dim, picked } }: NodeProps<PageNode>) {
  const glyph = <NodeIcon node={{ ...page, icon: null }} size={Math.round(r * 0.9)} />
  return (
    <button type="button" aria-pressed={picked} className={cx('graph-node', page.depth === 0 && 'is-centre', outside && 'is-outside', dim && 'is-dim', picked && 'is-picked')}
      style={{ '--hue': hue ?? 'var(--myo-muted)', '--title': `${title}px` } as React.CSSProperties}>
      {/* Lines run between the middles and are cut short at the circles (Line). */}
      <Handle type="source" position={Position.Top} className="graph-middle" /><Handle type="target" position={Position.Top} className="graph-middle" />
      <span className="graph-circle">
        {!page.icon ? glyph : isImageRef(page.icon) ? <IconImage icon={page.icon} size={2 * r} className="size-full" fallback={glyph} /> : <NodeIcon node={page} size={Math.round(r * 1.05)} />}
      </span>
      <span className="graph-title" style={{ maxWidth: TITLE_MAX + 2 }}>{page.title || '未命名'}</span>
    </button>
  )
  // Its place is a prop too; moving needs no new picture.
}, (a, b) => a.data === b.data)

const Line = memo(function Line({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<LineEdge>) {
  const { edge, dim, lit, outer, aside, from, to, spots, route } = data!
  const dx = targetX - sourceX, dy = targetY - sourceY, len = Math.hypot(dx, dy)
  if (len <= from + to) return null
  const point = (d: number) => ({ x: sourceX + dx * d / len, y: sourceY + dy * d / len })
  // While its ends are still on their way, a route is bent along with them.
  const points = route ? route.points.map((p, i, { length }) => {
    const k = i / (length - 1)
    return { x: p.x + (sourceX - route.from.x) * (1 - k) + (targetX - route.to.x) * k, y: p.y + (sourceY - route.from.y) * (1 - k) + (targetY - route.to.y) * k }
  }) : [point(from + 3), point(len - to - 3)]
  // A name stands at the end it is about: 「哥哥」 next to the brother.
  const name = (list: string[], spot: number | null | undefined, otherwise: number) => {
    if (!list.length) return null
    const { x, y } = along(points, spot ?? otherwise, !!route)
    return <div className={cx('graph-name', spot == null && !route?.against && 'has-no-room')} style={{ '--x': `${x}px`, '--y': `${y}px` } as React.CSSProperties}><span>{list.join('、')}</span></div>
  }
  return (
    <>
      <BaseEdge id={id} path={pathOf(points, !!route)} interactionWidth={0} className={cx('graph-line', outer && 'is-outer', aside && 'is-aside', route?.against && 'is-against', lit && 'is-lit', dim && 'is-dim')} />
      <EdgeLabelRenderer>
        <div className={cx('graph-names', outer && 'is-outer', aside && 'is-aside', lit && 'is-lit', dim && 'is-dim')}>
          {name(edge.labels, spots?.to, 0.7)}
          {name(edge.back, spots?.from, 0.3)}
        </div>
      </EdgeLabelRenderer>
    </>
  )
})

const nodeTypes = { page: PageCircle }
const edgeTypes = { line: Line }
