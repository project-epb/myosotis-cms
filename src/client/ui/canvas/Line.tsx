import { memo, type CSSProperties } from 'react'
import { BaseEdge, EdgeLabelRenderer, Position, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import type { CanvasEdge, CanvasEnd, CanvasSide } from '@/shared/canvas'
import { cx } from '../primitives'
import { cssColor } from './boardApi'
import type { End, Point } from './geometry'

export type LineEdge = Edge<{ item: CanvasEdge, from: End, to: End }, 'line'>

const OUT: Record<CanvasSide, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }
const SIDE: Record<CanvasSide, Position> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left }
/** How far from the card the thread itself stops, for the arrowhead or the pin that covers the rest. */
const GAP = 7, PIN = 4
const off = (e: End, d: number): Point => ({ x: e.x + OUT[e.side][0] * d, y: e.y + OUT[e.side][1] * d })

export function lineShape({ item, from, to }: LineEdge['data'] & {}) {
  const a = off(from, item.fromEnd === 'arrow' ? GAP : PIN), b = off(to, item.toEnd === 'none' ? PIN : GAP)
  const [path, x, y] = getBezierPath({ sourceX: a.x, sourceY: a.y, sourcePosition: SIDE[from.side], targetX: b.x, targetY: b.y, targetPosition: SIDE[to.side] })
  return { path, x, y }
}

function LineEnd({ at, kind }: { at: End, kind: CanvasEnd }) {
  if (kind === 'none') return <circle className="canvas-line-pin" {...((p: Point) => ({ cx: p.x, cy: p.y }))(off(at, PIN))} r={3.5} />
  const angle = { right: 180, left: 0, top: 90, bottom: 270 }[at.side], tip = off(at, 1)
  return <path className="canvas-line-arrow" d="M0 0L-10 -5L-7.5 0L-10 5Z" transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`} />
}

/** A thread from card to card: a pin where it starts, an arrowhead where it points, its words on a slip of paper. */
export const Line = memo(function Line({ id, data, selected }: EdgeProps<LineEdge>) {
  const { item, from, to } = data!
  const { path, x, y } = lineShape(data!)
  const color = cssColor(item.color)
  const style = color ? { '--c': color } as CSSProperties : undefined
  return (
    <g className={cx('canvas-line', selected && 'canvas-line-selected')} style={style}>
      <BaseEdge id={id} path={path} interactionWidth={24} />
      <LineEnd at={from} kind={item.fromEnd ?? 'none'} />
      <LineEnd at={to} kind={item.toEnd ?? 'arrow'} />
      {item.label && (
        <EdgeLabelRenderer>
          <div data-line={id} className={cx('canvas-line-label', color && 'canvas-tinted', selected && 'canvas-selected')} style={{ ...style, transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>{item.label}</div>
        </EdgeLabelRenderer>
      )}
    </g>
  )
})
