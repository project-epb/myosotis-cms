import { memo, type CSSProperties } from 'react'
import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react'
import { canvasColor, type CanvasEdge } from '@/shared/canvas'
import { ARROW, lineShape, type Mark, type Route } from '@/shared/canvas-lines'
import { cx } from '../primitives'

export type LineEdge = Edge<{ item: CanvasEdge, route: Route }, 'line'>

const LineEnd = ({ kind, x, y, angle }: Mark) => kind === 'none'
  ? <circle className="canvas-line-pin" cx={x} cy={y} r={3.5} />
  : <path className="canvas-line-arrow" d={ARROW} transform={`translate(${x} ${y}) rotate(${angle})`} />

/** A thread from card to card: a pin where it starts, an arrowhead where it points, its words on a slip of paper. */
export const Line = memo(function Line({ id, data, selected }: EdgeProps<LineEdge>) {
  const { item, route } = data!
  const { path, at, marks } = lineShape(item, route), { x, y } = at(0.5)
  const color = canvasColor(item.color)
  const style = color ? { '--c': color } as CSSProperties : undefined
  return (
    <g className={cx('canvas-line', selected && 'canvas-line-selected')} style={style}>
      <BaseEdge id={id} path={path} interactionWidth={24} className="canvas-thread" />
      <LineEnd {...marks[0]} />
      <LineEnd {...marks[1]} />
      {item.label && (
        <EdgeLabelRenderer>
          <div data-line={id} className={cx('canvas-line-label', color && 'canvas-tinted', selected && 'canvas-selected')} style={{ ...style, transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>{item.label}</div>
        </EdgeLabelRenderer>
      )}
    </g>
  )
})
