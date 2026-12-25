import type { Canvas, CanvasEdge, CanvasNode, CanvasSide } from '@/shared/canvas'
import { canvasTarget } from '@/shared/canvas'
import { fileUrl, thumbShrinks, type ThumbWidth } from '@/shared/model'

// A canvas drawn as static HTML for the public site (spec: 2026-12-26-canvas-pages, 14): cards placed absolutely over
// an SVG of the lines, in a box that scrolls. Everything here comes from a body anyone with edit access wrote: text is
// escaped, colours and addresses are let through only in the forms listed.

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** What cards show, resolved for the reader: null for anything missing or not theirs to see, which look the same. */
export interface CanvasParts {
  /** A note as HTML, by node id. */
  note(id: string): string
  page(id: string): { title: string, /** HTML */ icon: string, cover: string | null, description: string | null } | null
  view(id: string): { name: string, collection: string } | null
  file(id: string): { name: string, mime: string, width?: number | null } | null
}

/** The presets of the spec, in the body palette's colours. */
const PRESETS: Record<string, string> = { 1: '#d44c47', 2: '#d9730d', 3: '#cb912f', 4: '#448361', 5: '#2b8a8a', 6: '#9065b0' }
const colorOf = (c: string | undefined) => c === undefined ? null : Object.hasOwn(PRESETS, c) ? PRESETS[c] : /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : null

interface Box { x: number, y: number, w: number, h: number }
interface Point { x: number, y: number }
/** Browsers stop laying out past some ten million pixels; nobody arranges cards this far apart on purpose. */
const FAR = 1_000_000, LARGE = 20_000
const within = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)))
const boxOf = (n: CanvasNode): Box => ({ x: within(n.x, -FAR, FAR), y: within(n.y, -FAR, FAR), w: within(n.width, 1, LARGE), h: within(n.height, 1, LARGE) })

const OUT: Record<CanvasSide, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }
const anchor = (b: Box, side: CanvasSide): Point => ({ x: b.x + b.w / 2 * (1 + OUT[side].x), y: b.y + b.h / 2 * (1 + OUT[side].y) })
const step = (p: Point, side: CanvasSide, by: number): Point => ({ x: p.x + OUT[side].x * by, y: p.y + OUT[side].y * by })

/** The sides a line leaves and enters by when it names none: those facing each other across the wider gap. */
function facing(a: Box, b: Box): [CanvasSide, CanvasSide] {
  const dx = b.x + b.w / 2 - a.x - a.w / 2, dy = b.y + b.h / 2 - a.y - a.h / 2
  if (Math.abs(dx) - (a.w + b.w) / 2 >= Math.abs(dy) - (a.h + b.h) / 2) return dx >= 0 ? ['right', 'left'] : ['left', 'right']
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

const ARROW = 9
interface Curve { path: string, arrows: string[], /** Points along it, the middle one first. */ points: Point[] }
function curveOf(e: CanvasEdge, a: Box, b: Box): Curve {
  const [from, to] = e.fromNode === e.toNode ? ['right', 'bottom'] as const : facing(a, b)
  const s0 = e.fromSide ?? from, s1 = e.toSide ?? to
  const p0 = anchor(a, s0), p1 = anchor(b, s1)
  const bend = Math.min(200, Math.max(30, Math.hypot(p1.x - p0.x, p1.y - p0.y) / 2))
  const c0 = step(p0, s0, bend), c1 = step(p1, s1, bend)
  const heads = { from: e.fromEnd === 'arrow', to: e.toEnd !== 'none' }
  // The line stops inside the arrowhead: drawn to the card it would blunt the tip.
  const q0 = step(p0, s0, heads.from ? ARROW - 2 : 0), q1 = step(p1, s1, heads.to ? ARROW - 2 : 0)
  const at = (t: number): Point => {
    const u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return { x: q0.x * w[0] + c0.x * w[1] + c1.x * w[2] + q1.x * w[3], y: q0.y * w[0] + c0.y * w[1] + c1.y * w[2] + q1.y * w[3] }
  }
  const head = (tip: Point, side: CanvasSide) => {
    const base = step(tip, side, ARROW), across = { x: OUT[side].y * ARROW / 2, y: OUT[side].x * ARROW / 2 }
    return `M${xy(tip)}L${xy({ x: base.x + across.x, y: base.y + across.y })}L${xy({ x: base.x - across.x, y: base.y - across.y })}Z`
  }
  return {
    path: `M${xy(q0)}C${xy(c0)} ${xy(c1)} ${xy(q1)}`,
    arrows: [...(heads.from ? [head(p0, s0)] : []), ...(heads.to ? [head(p1, s1)] : [])],
    points: [at(0.5), at(0.2), at(0.35), at(0.65), at(0.8)],
  }
}
const num = (n: number) => String(Math.round(n * 10) / 10)
const xy = (p: Point) => `${num(p.x)},${num(p.y)}`

/** Free space around everything, in pixels, and what a line's label or a group's name may take beyond it. */
const PAD = 32, LABEL = { x: 100, y: 20 }, GROUP_NAME = 28

/** `myo:page/<id>` links are left for the caller to turn into the reader's addresses, as in rendered bodies. */
export function canvasHtml(c: Canvas, parts: CanvasParts): string {
  if (!c.nodes.length) return ''
  const boxes = new Map(c.nodes.map(n => [n.id, boxOf(n)]))
  const curves = c.edges.flatMap(e => {
    const a = boxes.get(e.fromNode), b = boxes.get(e.toNode)
    return a && b ? [{ e, curve: curveOf(e, a, b) }] : []
  })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const cover = (l: number, t: number, r: number, b: number) => { x0 = Math.min(x0, l); y0 = Math.min(y0, t); x1 = Math.max(x1, r); y1 = Math.max(y1, b) }
  for (const n of c.nodes) { const b = boxes.get(n.id)!; cover(b.x, b.y - (n.type === 'group' && n.label ? GROUP_NAME : 0), b.x + b.w, b.y + b.h) }
  for (const { e, curve } of curves) {
    for (const p of curve.points) cover(p.x, p.y, p.x, p.y)
    const [m] = curve.points
    if (e.label) cover(m.x - LABEL.x, m.y - LABEL.y, m.x + LABEL.x, m.y + LABEL.y)
  }
  x0 = Math.floor(x0) - PAD; y0 = Math.floor(y0) - PAD
  const width = Math.ceil(x1) + PAD - x0, height = Math.ceil(y1) + PAD - y0

  const tint = (color: string | undefined) => { const v = colorOf(color); return v ? `--c:${v}` : '' }
  const cards = c.nodes.filter(n => n.type !== 'group')
  const place = (n: CanvasNode, kind: string, inner: string) => {
    const b = boxes.get(n.id)!, color = tint(n.color)
    return `<div class="canvas-node canvas-${kind}${color ? ' canvas-tinted' : ''}" style="left:${b.x - x0}px;top:${b.y - y0}px;width:${b.w}px;height:${b.h}px${color && `;${color}`}">${inner}</div>`
  }
  const groups = c.nodes.flatMap(n => n.type === 'group' ? [place(n, 'group', n.label ? `<span class="canvas-group-name">${esc(n.label)}</span>` : '')] : [])
  const lines = curves.map(({ e, curve }) => {
    const color = tint(e.color)
    return `<g${color ? ` style="${color}"` : ''}><path class="canvas-line" d="${curve.path}"/>${curve.arrows.map(d => `<path class="canvas-arrow" d="${d}"/>`).join('')}</g>`
  })
  const labels = curves.flatMap(({ e, curve: { points: [m] } }) => {
    const color = tint(e.color)
    return e.label ? [`<span class="canvas-label" style="left:${num(m.x - x0)}px;top:${num(m.y - y0)}px${color && `;${color}`}">${esc(e.label)}</span>`] : []
  })
  // Browsers that know scroll-initial-target open the box at a card where the corner would be empty: on a phone, or
  // on any screen when the nearest card is far off.
  const near = cards.map(n => boxes.get(n.id)!).reduce<Box | null>((best, b) => !best || b.x + b.y < best.x + best.y ? b : best, null)
  const beyond = (w: number, h: number) => near && (near.x - x0 > w || near.y - y0 > h)
  const start = near && beyond(240, 320) ? `<i class="canvas-start${beyond(1000, 600) ? ' canvas-start-far' : ''}" style="left:${near.x - x0 - PAD}px;top:${near.y - y0 - PAD}px"></i>` : ''
  return `<div class="canvas" role="region" aria-label="白板" tabindex="0" style="--w:${width}px"><div class="canvas-board" style="width:${width}px;height:${height}px">${start}${groups.join('')}`
    + `<svg width="${width}" height="${height}" viewBox="${x0} ${y0} ${width} ${height}" aria-hidden="true">${lines.join('')}</svg>`
    + `${cards.map(n => card(n, boxes.get(n.id)!, parts, place)).join('')}${labels.join('')}</div></div>`
}

const HIDDEN = '不存在或无权查看'
function card(n: CanvasNode, box: Box, parts: CanvasParts, place: (n: CanvasNode, kind: string, inner: string) => string): string {
  if (n.type === 'text') return place(n, 'note', `<div class="canvas-text">${parts.note(n.id)}</div>`)
  if (n.type === 'link') {
    const url = webUrl(n.url)
    return place(n, 'web', url ? `<a href="${esc(url.href)}" class="canvas-title" rel="noopener nofollow">${esc(url.host)}</a><span class="canvas-sub">${esc(n.url)}</span>` : `<span class="canvas-sub">${esc(n.url)}</span>`)
  }
  if (n.type !== 'file') return ''
  const target = canvasTarget(n.file)
  if (target?.kind === 'page') {
    const p = parts.page(target.id)
    if (!p) return place(n, 'gone', HIDDEN)
    const cover = p.cover && box.h >= 140 ? `<img class="canvas-cover" src="${esc(p.cover)}" alt="" loading="lazy">` : ''
    return place(n, 'page', `${cover}<div class="canvas-about"><a href="myo:page/${esc(target.id)}" class="canvas-title">${p.icon}${esc(p.title || '未命名')}</a>${p.description ? `<span class="canvas-sub">${esc(p.description)}</span>` : ''}</div>`)
  }
  if (target?.kind === 'view') {
    const v = parts.view(target.id)
    return v ? place(n, 'view', `<a href="myo:page/${esc(v.collection)}" class="canvas-title">${esc(v.name || '未命名')}</a>`) : place(n, 'gone', HIDDEN)
  }
  const f = target && parts.file(target.id)
  if (!f) return place(n, 'gone', `找不到文件<span class="canvas-sub">${target ? '' : esc(n.file)}</span>`)
  if (!f.mime.startsWith('image/')) return place(n, 'web', `<a href="${fileUrl(target!.id)}" class="canvas-title">${esc(f.name)}</a>`)
  // Twice the card's width, for dense screens; the original when no thumbnail is smaller.
  const w: ThumbWidth = box.w <= 160 ? 320 : box.w <= 400 ? 800 : 1600
  return place(n, 'image', `<img src="${fileUrl(target!.id, thumbShrinks(f, w) ? w : undefined)}" alt="${esc(f.name)}" loading="lazy" data-full="${fileUrl(target!.id)}">`)
}

function webUrl(s: string) {
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u : null } catch { return null }
}

// The box is wider than the text column when the board is, up to the window. In the app's layer, like the site's CSS.
export const CANVAS_CSS = `@layer myo{
.canvas{position:relative;left:50%;transform:translateX(-50%);width:max(100%,min(100vw - 2.5rem,var(--w)));max-height:78svh;overflow:auto;border:1px solid var(--myo-line);border-radius:10px;background:var(--myo-sunken);font:14px/1.6 var(--font-sans);scrollbar-width:thin;scrollbar-color:var(--myo-line-strong) transparent}
.canvas:focus-visible{outline:2px solid var(--myo-accent);outline-offset:2px}
.canvas-board{position:relative;margin:0 auto}
.canvas-board>svg{position:absolute;inset:0;pointer-events:none;overflow:visible}
.canvas-board g{--l:var(--c,var(--myo-muted))}.canvas-line{fill:none;stroke:var(--l);stroke-width:2}.canvas-arrow{fill:var(--l);stroke:var(--l);stroke-width:1;stroke-linejoin:round}
.canvas-node{position:absolute;box-sizing:border-box;border:1px solid var(--c,var(--myo-line-strong));border-radius:8px;overflow:hidden;background:var(--myo-surface);color:var(--myo-ink)}
.canvas-start{position:absolute;width:1px;height:1px}.canvas-start-far{scroll-initial-target:nearest}@media (max-width:48rem){.canvas-start{scroll-initial-target:nearest}}
.canvas-tinted{background:color-mix(in srgb,var(--c) 9%,var(--myo-surface))}
.canvas-group{overflow:visible;border-style:dashed;border-radius:12px;background:color-mix(in srgb,var(--c,var(--myo-muted)) 6%,transparent)}
.canvas-group-name{position:absolute;left:4px;bottom:100%;max-width:100%;padding-bottom:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:500;color:color-mix(in srgb,var(--c,var(--myo-muted)) 75%,var(--myo-ink))}
.canvas-text{height:100%;box-sizing:border-box;overflow:auto;padding:10px 14px;font-family:var(--font-body);font-size:15px;line-height:1.65;overflow-wrap:anywhere;scrollbar-width:thin;scrollbar-color:var(--myo-line-strong) transparent}
.canvas-text>:first-child,.canvas-text>:first-child>table{margin-top:0}.canvas-text>:last-child{margin-bottom:0}.canvas-text :where(p,ul,ol,blockquote,pre,table,aside,details){margin-block:.5em}.canvas-text :where(li){margin-block:.15em}.canvas-text :where(ul,ol){padding-inline-start:1.4em}.canvas-text :where(img){margin-block:0}
.canvas-page,.canvas-web,.canvas-view,.canvas-gone{display:flex;flex-direction:column}.canvas-web,.canvas-view,.canvas-gone{justify-content:center;gap:2px;padding:10px 14px}
.canvas-page:has(a),.canvas-web:has(a),.canvas-view:has(a){transition:border-color .15s}.canvas-page:has(a):hover,.canvas-web:has(a):hover,.canvas-view:has(a):hover{border-color:var(--c,var(--myo-accent))}
.canvas .canvas-cover{flex:1 1 0;min-height:0;width:100%;max-height:none;margin:0;border-radius:0;object-fit:cover}
.canvas-about{display:flex;flex-direction:column;gap:2px;padding:10px 14px;min-height:0}.canvas-about:only-child{margin:auto 0;overflow:hidden}
.canvas .canvas-title{color:inherit;font-weight:500;text-decoration:none;overflow-wrap:anywhere}.canvas a.canvas-title::after{content:'';position:absolute;inset:0}
.canvas-sub{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:12.5px;line-height:1.5;color:var(--myo-muted);overflow-wrap:anywhere}
.canvas-view .canvas-title::before{content:'';display:inline-block;width:1em;height:1em;margin-right:.4em;vertical-align:-.12em;border:1.5px solid var(--myo-muted);border-radius:3px;background:linear-gradient(var(--myo-muted),var(--myo-muted)) 0 34%/100% 1.5px no-repeat,linear-gradient(var(--myo-muted),var(--myo-muted)) 38% 0/1.5px 100% no-repeat;box-sizing:border-box}
.canvas-gone{align-items:center;text-align:center;border-style:dashed;background:transparent;color:var(--myo-muted);font-size:13px}
.canvas .canvas-image img{display:block;width:100%;height:100%;max-height:none;margin:0;border-radius:0;object-fit:contain}
.canvas-label{position:absolute;transform:translate(-50%,-50%);width:max-content;max-width:12rem;padding:1px 8px;border:1px solid var(--c,var(--myo-line-strong));border-radius:999px;background:var(--myo-paper);color:var(--myo-ink-soft);font-size:12.5px;line-height:1.5;text-align:center;overflow-wrap:anywhere}
}`
