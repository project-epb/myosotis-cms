import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from '@codemirror/view'
import { other, SIDES, type Side, type State, type Uneven, type World } from './split-walk'
import { SPLIT_WAYS, type SplitWay } from '../../prefs'
import { maxScroll, scrollBox } from './split-blocks'
import viewSource from './SplitView.tsx?raw'
import walkSource from './split-walk.ts?raw'

/**
 * What the split view goes by, drawn over it: `?debug=split`, on the dev server only (SplitView imports this behind
 * import.meta.env.DEV). It only reads what is worked out already, on a canvas of its own outside of the panes.
 */
export interface Look {
  l: HTMLElement
  r: HTMLElement
  view: EditorView
  /** Null while heights are being found anew. */
  world: World | null
  blocks: { from: number, to: number, top: number, bottom: number }[] | null
  state: State
  late: Record<Side, number>
  owed: number
  last: Side | null
  how: string
}

/** Sides that should be level and are further apart than this are shown as owing. */
const OFF = 2
const COLORS = { head: '59,130,246', torn: '249,115,22', tail: '34,197,94', owes: '239,68,68', plain: '140,140,140', far: '139,92,246' }
type Color = keyof typeof COLORS
const NAMES: Record<Color, string> = { head: '头粘着', torn: '扯断等待', tail: '尾粘着', owes: '欠差距', plain: '普通', far: '不在粘' }

interface Pair { from: number, line: number, kind: string, head: Record<Side, number>, end: Record<Side, number>, u?: Uneven, i: number }

/** The kind of a block by how its source starts, nothing of what it says. */
function kindOf(text: string) {
  const m = /^(?::{2,}|`{3,})\s*([\w-]+)/.exec(text)
  return m ? m[1] : /^#+ /.test(text) ? 'heading' : /^(?:[-*+]|\d+[.)]) /.test(text) ? 'list' : /^>/.test(text) ? 'quote' : /^\|/.test(text) ? 'table' : /^(?:-{3,}|\*{3,})\s*$/.test(text) ? 'rule' : /^`{3,}/.test(text) ? 'code' : 'text'
}

function pairsOf({ l, view, world, blocks }: Look): Pair[] {
  const zero = view.documentTop - l.getBoundingClientRect().top + l.scrollTop, size = view.state.doc.length
  return blocks!.map(b => {
    const from = Math.min(b.from, size), line = view.state.doc.lineAt(from), i = world!.blocks.findIndex(u => u.from === b.from), u = world!.blocks[i]
    return {
      from: b.from, line: line.number, kind: kindOf(line.text), i, u,
      head: u?.head ?? { left: zero + view.lineBlockAt(from).top, right: b.top },
      end: u?.tail ?? { left: zero + view.lineBlockAt(Math.min(b.to, size)).bottom, right: b.bottom },
    }
  })
}

/** How a pair stands by the state, and by how much it is off that on the screen. */
function standing(p: Pair, { state, world }: Look, top: Record<Side, number>): { is: Color, off: number } {
  const apart = (at: Record<Side, number>) => at.right - top.right - at.left + top.left
  if (!p.u) {
    const { blocks } = world!, before = blocks[state.i - 1], next = blocks[state.i]
    // Level is only what is between the block that is stuck by its tail and the one stuck by its head, while neither is torn apart.
    const level = !state.torn && p.head.left >= (before?.tail.left ?? 0) - 1 && (!next || p.head.left <= next.head.left + 1)
    return { is: 'plain', off: level ? apart(p.head) : 0 }
  }
  if (p.i === state.i && !state.torn) return { is: 'head', off: apart(p.head) }
  if (p.i === state.i - 1 && !state.torn) return { is: 'tail', off: apart(p.end) }
  if (p.i !== state.i) return { is: 'far', off: 0 }
  // The shorter side belongs between where the heads and where the tails are level.
  const [a, b] = [apart(p.head), apart(p.end)].sort((x, y) => x - y)
  return { is: 'torn', off: a > 0 ? a : b < 0 ? b : 0 }
}

async function blob(text: string) {
  const body = new TextEncoder().encode(text), head = new TextEncoder().encode(`blob ${body.length}\0`)
  const all = new Uint8Array(head.length + body.length)
  all.set(head); all.set(body, head.length)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].slice(0, 4).map(n => n.toString(16).padStart(2, '0')).join('').slice(0, 7)
}

const n1 = (n: number) => String(Math.round(n * 10) / 10)
const both = (at: Record<Side, number>) => `{ left: ${n1(at.left)}, right: ${n1(at.right)} }`

const over = { position: 'fixed', pointerEvents: 'none', zIndex: 40 } as const
const board = { ...over, margin: 0, padding: '6px 8px', borderRadius: 4, background: 'rgba(0,0,0,.82)', color: '#e5e5e5', font: '10.5px/1.45 ui-monospace, Menlo, Consolas, monospace' } as const

export default function SplitDebug({ way, look }: { way: SplitWay, look?: () => Look | null }) {
  return look ? <Rod look={look} /> : <Plain way={way} />
}

/** The way it scrolls and how far, and how high each blank space is, which has it written on. */
function Plain({ way }: { way: SplitWay }) {
  const text = useRef<HTMLPreElement>(null)
  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const area = document.querySelector<HTMLElement>('[data-split]'), [l, r] = area?.children ?? []
      if (!area || !l || !r || !text.current) return
      const box = scrollBox(area) ?? document.scrollingElement!, count = (el: Element) => { const all = [...el.querySelectorAll<HTMLElement>('[data-blank]')].map(b => Number(b.dataset.blank)); return `${all.length} 段共 ${all.reduce((a, b) => a + b, 0)}` }
      const next = way === 'cut'
        ? `${SPLIT_WAYS[way].name}  页面 scrollTop ${n1(box.scrollTop)} / ${n1(maxScroll(box))}\n栏高 左 ${n1(l.getBoundingClientRect().height)} 右 ${n1(r.getBoundingClientRect().height)}\n空白 左 ${count(l)} 右 ${count(r)}`
        : `${SPLIT_WAYS[way].name}\nscrollTop 左 ${n1(l.scrollTop)} / ${n1(maxScroll(l))} 右 ${n1(r.scrollTop)} / ${n1(maxScroll(r))}`
      if (text.current.textContent !== next) text.current.textContent = next
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [way])
  return createPortal(<>
    {way === 'cut' && <style>{`[data-blank]::after { content: '补 ' attr(data-blank); position: absolute; right: 8px; bottom: 2px; font: 11px ui-monospace, monospace; color: rgb(249,115,22); }`}</style>}
    <pre ref={text} aria-hidden style={{ ...board, right: 12, bottom: 8 }} />
  </>, document.body)
}

function Rod({ look }: { look: () => Look | null }) {
  const canvas = useRef<HTMLCanvasElement>(null), text = useRef<HTMLPreElement>(null)
  useEffect(() => {
    let frame = 0, world: World | null = null, pairs: Pair[] = [], was: Record<Side, number> | null = null, moved = { left: 0, right: 0 }, code = '…'
    // Without a secure context there is no digest: over plain http from another computer.
    if (crypto.subtle) void Promise.all([blob(viewSource), blob(walkSource)]).then(h => { code = `SplitView ${h[0]} walk ${h[1]}` })
    else code = '非安全地址，算不出'
    const ua = /(Edg|Firefox|Chrome|Version)\/([\d.]+)/.exec(navigator.userAgent), browser = `${ua?.[1] === 'Version' ? 'Safari' : ua?.[1] ?? '?'} ${ua?.[2] ?? ''} ${navigator.platform}`

    const draw = () => {
      frame = requestAnimationFrame(draw)
      const v = look(), c = canvas.current!, g = c.getContext('2d')!
      if (!v || !v.world || !v.blocks) return
      if (v.world !== world) { world = v.world; pairs = pairsOf(v) }
      const { l, r, state } = v, L = l.getBoundingClientRect(), R = r.getBoundingClientRect(), px = window.devicePixelRatio || 1
      const top = { left: l.scrollTop, right: r.scrollTop }
      if (was && (was.left !== top.left || was.right !== top.right)) moved = { left: top.left - was.left, right: top.right - was.right }
      was = top
      const w = R.right - L.left, h = L.height
      if (c.width !== Math.round(w * px) || c.height !== Math.round(h * px)) { c.width = Math.round(w * px); c.height = Math.round(h * px) }
      Object.assign(c.style, { left: `${L.left}px`, top: `${L.top}px`, width: `${w}px`, height: `${h}px` })
      g.setTransform(px, 0, 0, px, 0, 0)
      g.clearRect(0, 0, w, h)
      g.font = '11px ui-monospace, Menlo, Consolas, monospace'
      const x = { left: [0, L.width], right: [R.left - L.left, w] }, mid = R.left - L.left, tooth = { left: mid - 20, right: mid + 20 }
      const seg = (x1: number, y1: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke() }

      for (const p of pairs) {
        const y = { left: p.head.left - top.left, right: p.head.right - top.right }, e = { left: p.end.left - top.left, right: p.end.right - top.right }
        if (SIDES.every(s => e[s] < 0 || y[s] > h)) continue
        const { is, off } = standing(p, v, top), color = Math.abs(off) > OFF ? 'owes' : is, rgb = COLORS[color]
        g.lineWidth = 1
        for (const s of SIDES) {
          g.fillStyle = `rgba(${rgb},${color === 'plain' ? 0.07 : color === 'far' ? 0.1 : 0.2})`
          g.fillRect(x[s][0], y[s], x[s][1] - x[s][0], e[s] - y[s] - 1)
          // Teeth at the head and the tail, on the side's own height.
          g.strokeStyle = `rgba(${rgb},${color === 'plain' ? 0.45 : 1})`
          g.beginPath(); g.moveTo(mid + (tooth[s] - mid) * 0.4, y[s] + 0.5); g.lineTo(tooth[s], y[s] + 0.5); g.lineTo(tooth[s], e[s] - 1.5); g.lineTo(mid + (tooth[s] - mid) * 0.4, e[s] - 1.5); g.stroke()
        }
        if (is === 'head' || is === 'tail') { const at = is === 'head' ? y : e, d = is === 'head' ? 0.5 : -1.5; g.lineWidth = 3; seg(tooth.left, at.left + d, tooth.right, at.right + d) }
        if (p.u) {
          // What comes to the lower line: the shorter side's last line.
          const s = p.u.short, b = p.u.bottom - top[s]
          g.lineWidth = 1; g.setLineDash([2, 3]); seg(x[s][0], b, x[s][1], b); g.setLineDash([])
          g.fillStyle = `rgb(${rgb})`
          const label = `${p.line} ${p.kind} ${NAMES[is]}${Math.abs(off) > OFF ? ` 差${n1(off)}` : ''}`
          for (const s of SIDES) if (e[s] > 14 && y[s] < h) g.fillText(label, x[s][1] - g.measureText(label).width - 34, Math.max(12, y[s] + 12))
        }
      }
      g.strokeStyle = g.fillStyle = 'rgb(236,72,153)'; g.lineWidth = 1
      for (const [y, name] of [[v.world.edge, '上线'], [h - v.world.edge, '下线']] as const) { seg(0, y, w, y); g.fillText(`${name} ${n1(v.world.edge)}`, 4, y - 4) }

      const now = v.world.blocks[state.i], p = pairs.find(p => p.u && p.i === state.i), before = pairs.find(p => p.u && p.i === state.i - 1)
      const row = (p: Pair | undefined, u: Uneven | undefined) => {
        if (!p || !u) return '无'
        const s = standing(p, v, top), a = u.head.right - top.right - u.head.left + top.left, b = u.tail.right - top.right - u.tail.left + top.left
        return `第 ${p.line} 行 ${p.kind} ${NAMES[s.is]} 欠 ${n1(s.off)} hL ${n1(u.tail.left - u.head.left)} hR ${n1(u.tail.right - u.head.right)} 头差 ${n1(a)} 尾差 ${n1(b)}\n    { from: ${u.from}, head: ${both(u.head)}, tail: ${both(u.tail)}, short: '${u.short}', bottom: ${n1(u.bottom)} }`
      }
      const next = [
        `滚动 ${v.last === 'left' ? '左' : v.last === 'right' ? '右' : '无'} ${v.how}  末帧位移 左 ${n1(moved.left)} 右 ${n1(moved.right)}  还没走 滚轮 ${n1(v.owed)} 补 ${both(v.late)}`,
        `scrollTop ${both(top)}`,
        `state { at: ${both(state.at)}, i: ${state.i}, torn: ${state.torn}, hand: ${state.hand} }`,
        `world { max: ${both(v.world.max)}, height: ${n1(v.world.height)}, edge: ${n1(v.world.edge)} } 悬殊块 ${v.world.blocks.length}`,
        `前 ${row(before, v.world.blocks[state.i - 1])}`,
        `当 ${row(p, now)}`,
        `栏 ${n1(l.clientWidth)}/${n1(r.clientWidth)}×${n1(h)} 短侧 ${now ? (other(now.short) === 'left' ? '右' : '左') : '无'} 缩放 ${n1(px)} ${browser}`,
        `代码 ${code}（git hash-object）`,
      ].join('\n')
      const t = text.current!
      if (t.textContent !== next) t.textContent = next
      Object.assign(t.style, { right: `${window.innerWidth - R.right + 12}px`, bottom: `${window.innerHeight - R.bottom + 8}px` })
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [look])
  return createPortal(<>
    <canvas ref={canvas} aria-hidden style={over} />
    <pre ref={text} aria-hidden style={board} />
  </>, document.body)
}
