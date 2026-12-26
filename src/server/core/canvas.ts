import { CANVAS_GRID, canvasColor, canvasTarget, type Canvas, type CanvasLook, type CanvasNode } from '@/shared/canvas'
import { ARROW, lineShape, routes, type Box, type Mark } from '@/shared/canvas-lines'
import { cropPosition, fileUrl, thumbShrinks, type Face, type ThumbWidth } from '@/shared/model'

// A canvas drawn as static HTML for the public site (spec: 2026-12-26-canvas-pages, 14): cards placed absolutely over
// an SVG of the lines, in a box that scrolls. Everything here comes from a body anyone with edit access wrote: text is
// escaped, colours and addresses are let through only in the forms listed.

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** What cards show, resolved for the reader: null for anything missing or not theirs to see, which look the same. */
export interface CanvasParts {
  /** A note as HTML, by node id. */
  note(id: string): string
  page(id: string): { title: string, /** HTML */ icon: string, image: string | null, imagePosition: number | null, face?: Face, text: string } | null
  view(id: string): { name: string, collection: string, /** The collection's. */ title: string } | null
  file(id: string): { name: string, mime: string, width?: number | null } | null
}

/** Browsers stop laying out past some ten million pixels; nobody arranges cards this far apart on purpose. */
const FAR = 1_000_000, LARGE = 20_000
const within = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)))
const boxOf = (n: CanvasNode): Box => ({ x: within(n.x, -FAR, FAR), y: within(n.y, -FAR, FAR), width: within(n.width, 1, LARGE), height: within(n.height, 1, LARGE) })

/** Free space around everything, in pixels, and what a line's label or a group's name may take beyond it. */
const PAD = 32, LABEL = { x: 100, y: 20 }, GROUP_NAME = 32

/** `myo:page/<id>` links are left for the caller to turn into the reader's addresses, as in rendered bodies. */
export function canvasHtml(c: Canvas, look: CanvasLook, parts: CanvasParts): string {
  if (!c.nodes.length) return ''
  const boxes = new Map(c.nodes.map(n => [n.id, boxOf(n)]))
  const places = routes(c.edges, boxes)
  const lines = c.edges.flatMap(e => { const r = places.get(e.id); return r ? [{ e, ...lineShape(e, r) }] : [] })
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const cover = (l: number, t: number, r: number, b: number) => { x0 = Math.min(x0, l); y0 = Math.min(y0, t); x1 = Math.max(x1, r); y1 = Math.max(y1, b) }
  for (const n of c.nodes) { const b = boxes.get(n.id)!; cover(b.x, b.y - (n.type === 'group' && n.label ? GROUP_NAME : 0), b.x + b.width, b.y + b.height) }
  for (const { e, at } of lines) {
    for (const p of [0.2, 0.35, 0.5, 0.65, 0.8].map(at)) cover(p.x, p.y, p.x, p.y)
    const m = at(0.5)
    if (e.label) cover(m.x - LABEL.x, m.y - LABEL.y, m.x + LABEL.x, m.y + LABEL.y)
  }
  x0 = Math.floor(x0) - PAD; y0 = Math.floor(y0) - PAD
  const width = Math.ceil(x1) + PAD - x0, height = Math.ceil(y1) + PAD - y0

  const tint = (color: string | undefined) => { const v = canvasColor(color); return v ? `--c:${v}` : '' }
  const cards = c.nodes.filter(n => n.type !== 'group')
  const place = (n: CanvasNode, kind: string, inner: string) => {
    const b = boxes.get(n.id)!, color = tint(n.color)
    return `<div class="canvas-card canvas-${n.type}${kind && ` ${kind}`}${color ? ' canvas-tinted' : ''}" style="left:${b.x - x0}px;top:${b.y - y0}px;width:${b.width}px;height:${b.height}px${color && `;${color}`}">${inner}</div>`
  }
  // Larger groups lie lower, as in the editor.
  const groups = c.nodes.flatMap(n => n.type === 'group' ? [n] : []).sort((a, b) => b.width * b.height - a.width * a.height)
    .map(n => place(n, '', n.label ? `<span class="canvas-group-name">${esc(n.label)}</span>` : ''))
  const drawn = lines.map(({ e, path, marks }) => {
    const color = tint(e.color)
    return `<g class="canvas-line"${color ? ` style="${color}"` : ''}><path class="canvas-thread" d="${path}"/>${marks.map(mark).join('')}</g>`
  })
  const labels = lines.flatMap(({ e, at }) => {
    const color = tint(e.color), m = at(0.5)
    return e.label ? [`<span class="canvas-line-label${color ? ' canvas-tinted' : ''}" style="left:${Math.round(m.x - x0)}px;top:${Math.round(m.y - y0)}px${color && `;${color}`}">${esc(e.label)}</span>`] : []
  })
  // Browsers that know scroll-initial-target open the box at a card where the corner would be empty: on a phone, or
  // on any screen when the nearest card is far off.
  const near = cards.map(n => boxes.get(n.id)!).reduce<Box | null>((best, b) => !best || b.x + b.y < best.x + best.y ? b : best, null)
  const beyond = (w: number, h: number) => near && (near.x - x0 > w || near.y - y0 > h)
  const start = near && beyond(240, 320) ? `<i class="canvas-start${beyond(1000, 600) ? ' canvas-start-far' : ''}" style="left:${near.x - x0 - PAD}px;top:${near.y - y0 - PAD}px"></i>` : ''
  // The pattern lies on the same grid as the cards, which are centred in the box when it is the wider one.
  const ground = `--gx:${-x0 - width / 2}px;--gy:${-y0}px;--g:${CANVAS_GRID}px`
  return `<div class="canvas" role="region" aria-label="白板" tabindex="0" style="--w:${width}px"${look.theme ? ` data-theme="${look.theme}"` : ''}><div class="canvas-ground canvas-${look.pattern}" style="${ground}"><div class="canvas-board" style="width:${width}px;height:${height}px">${start}${groups.join('')}`
    + `<svg width="${width}" height="${height}" viewBox="${x0} ${y0} ${width} ${height}" aria-hidden="true">${drawn.join('')}</svg>`
    + `${cards.map(n => card(n, boxes.get(n.id)!, parts, place)).join('')}${labels.join('')}</div></div></div>`
}

const mark = ({ kind, x, y, angle }: Mark) => kind === 'none' ? `<circle class="canvas-line-pin" cx="${x}" cy="${y}" r="3.5"/>` : `<path class="canvas-line-arrow" d="${ARROW}" transform="translate(${x} ${y}) rotate(${angle})"/>`

const gone = (html: string) => `<div class="canvas-gone">${html}</div>`
const HIDDEN = gone('不存在或无权查看')
function card(n: CanvasNode, box: Box, parts: CanvasParts, place: (n: CanvasNode, kind: string, inner: string) => string): string {
  if (n.type === 'text') return place(n, '', `<div class="canvas-note-text">${parts.note(n.id)}</div>`)
  if (n.type === 'link') {
    const url = webUrl(n.url)
    return place(n, '', url ? `<a href="${esc(url.href)}" class="canvas-title" rel="noopener nofollow">${esc(url.host)}</a><span class="canvas-sub">${esc(n.url)}</span>` : `<span class="canvas-sub">${esc(n.url)}</span>`)
  }
  if (n.type !== 'file') return ''
  const target = canvasTarget(n.file)
  if (target?.kind === 'page') {
    const p = parts.page(target.id)
    if (!p) return place(n, '', HIDDEN)
    const cover = p.image && box.height >= 120 ? `<span class="canvas-cover"><img src="${esc(p.image)}" alt="" loading="lazy" style="object-position:${cropPosition('card', p.imagePosition, p.face)}"></span>` : ''
    return place(n, 'canvas-page', `${cover}<div class="canvas-about"><a href="myo:page/${esc(target.id)}" class="canvas-title">${p.icon}${esc(p.title || '未命名')}</a>${p.text ? `<span class="canvas-sub">${esc(p.text)}</span>` : ''}</div>`)
  }
  if (target?.kind === 'view') {
    const v = parts.view(target.id)
    return v ? place(n, 'canvas-view', `<a href="myo:page/${esc(v.collection)}" class="canvas-title"><span class="mention-icon mention-glyph-collection"></span>${esc(v.title || '未命名集合')} · ${esc(v.name || '未命名')}</a>`) : place(n, '', HIDDEN)
  }
  const f = target && parts.file(target.id)
  if (!f) return place(n, '', gone(`找不到这个文件${target ? '' : `<span class="canvas-sub">${esc(n.file)}</span>`}`))
  const file = { ...f, id: target!.id }
  if (!f.mime.startsWith('image/')) return place(n, 'canvas-link', `<a href="${fileUrl(file)}" class="canvas-title">${esc(f.name)}</a>`)
  // Twice the card's width, for dense screens; the original when no thumbnail is smaller.
  const w: ThumbWidth = box.width <= 160 ? 320 : box.width <= 400 ? 800 : 1600
  return place(n, 'canvas-photo', `<img src="${fileUrl(file, thumbShrinks(f, w) ? w : undefined)}" alt="${esc(f.name)}" loading="lazy" data-full="${fileUrl(file)}">`)
}

function webUrl(s: string) {
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u : null } catch { return null }
}

// Only what the static drawing needs besides shared/canvas.css. The box is wider than the text column when the board
// is, up to the window. In the app's layer, like the site's CSS.
export const CANVAS_CSS = `@layer myo{
.canvas{position:relative;left:50%;transform:translateX(-50%);width:max(100%,min(100vw - 2.5rem,var(--w)));max-height:78svh;overflow:auto;border:1px solid var(--myo-line);border-radius:10px;font:14px/1.6 var(--font-sans);scrollbar-width:thin;scrollbar-color:var(--myo-line-strong) transparent}
.canvas:focus-visible{outline:2px solid var(--myo-accent);outline-offset:2px}
.canvas-board{position:relative;margin:0 auto}
.canvas-ground{min-width:100%;width:max-content}
.canvas-dots{background:radial-gradient(circle,var(--canvas-dot) 1px,transparent 1.5px) calc(50% + var(--gx)) calc(var(--gy) - var(--g)/2)/var(--g) var(--g)}
.canvas-lines{--b:calc(var(--g)*5);--m:calc(50% + var(--g)/2 + var(--gx));--s:calc(50% + var(--b)/2 + var(--gx));background:linear-gradient(90deg,var(--canvas-rule-strong) 1px,transparent 1px) var(--s) 0/var(--b) var(--b),linear-gradient(var(--canvas-rule-strong) 1px,transparent 1px) 0 var(--gy)/var(--b) var(--b),linear-gradient(90deg,var(--canvas-rule) 1px,transparent 1px) var(--m) 0/var(--g) var(--g),linear-gradient(var(--canvas-rule) 1px,transparent 1px) 0 var(--gy)/var(--g) var(--g)}
.canvas-board>svg{position:absolute;inset:0;pointer-events:none;overflow:visible}
.canvas-card{position:absolute;box-sizing:border-box;overflow:hidden}.canvas-group{overflow:visible}
.canvas-start{position:absolute;width:1px;height:1px}.canvas-start-far{scroll-initial-target:nearest}@media (max-width:48rem){.canvas-start{scroll-initial-target:nearest}}
.canvas-note-text{height:100%;box-sizing:border-box;overflow:auto;font-family:var(--font-body);overflow-wrap:anywhere;scrollbar-width:thin;scrollbar-color:var(--myo-line-strong) transparent}
.canvas-page,.canvas-link{display:flex;flex-direction:column;justify-content:center}.canvas-link,.canvas-view{gap:2px;padding:6px 12px}.canvas .canvas-link .canvas-sub{-webkit-line-clamp:1}.canvas-page{padding:6px}
.canvas-card:has(>a,>.canvas-about>a){transition:border-color .15s}.canvas-card:has(>a,>.canvas-about>a):hover{border-color:var(--c,var(--myo-accent))}
.canvas .canvas-cover{flex:1 1 0;min-height:0;width:100%;margin:0 0 6px;border-radius:3px;overflow:hidden;container-type:size}.canvas .canvas-cover img{display:block;width:100%;height:100%;max-height:none;margin:0;border-radius:0;object-fit:cover}
.canvas-about{display:flex;flex-direction:column;gap:2px;min-height:0;overflow:hidden;padding:0 8px 2px}
.canvas .canvas-title{color:inherit;font-size:15px;line-height:1.45;font-weight:500;text-decoration:none;overflow-wrap:anywhere}.canvas a.canvas-title::after{content:'';position:absolute;inset:0}
.canvas-sub{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:12.5px;line-height:1.5;color:var(--myo-muted);overflow-wrap:anywhere}
.canvas-gone{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:0 12px;text-align:center;color:var(--myo-muted);font-size:13px}
.canvas .canvas-photo img{display:block;width:100%;height:100%;max-height:none;margin:0;border-radius:2px;object-fit:cover}
.canvas-line-label{transform:translate(-50%,-50%);width:max-content}
}`
