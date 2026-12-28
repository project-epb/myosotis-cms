import { useLayoutEffect, useRef } from 'react'
import type { Face } from '@/shared/model'
import { boxAt, boxOf, boxTo, faceOf, type Box, type Point } from '../faceBox'
import { cx } from './primitives'

/** Shortest side of a box on screen, in px. A press that does not get that far draws nothing. */
const MIN = 16
/** Mostly outside the box, or the handles of a small one would leave nothing to move it by. */
const CORNERS = [
  { left: true, up: true, at: '-left-6 -top-6 cursor-nwse-resize', dot: 'right-1 bottom-1' },
  { left: false, up: true, at: '-right-6 -top-6 cursor-nesw-resize', dot: 'left-1 bottom-1' },
  { left: true, up: false, at: '-left-6 -bottom-6 cursor-nesw-resize', dot: 'right-1 top-1' },
  { left: false, up: false, at: '-right-6 -bottom-6 cursor-nwse-resize', dot: 'left-1 top-1' },
]

/** Lies over a picture of `width` × `height` and takes the box around its face, by mouse or finger: drawn, moved, or pulled by a corner. */
export function FaceFrame({ face, width, height, onChange }: { face: Face, width: number, height: number, onChange: (face: Face) => void }) {
  const area = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const size = { width, height }, box = boxOf(face, size)
  const drag = useRef<{ to: (p: Point) => Box | null, before: Face } | null>(null)
  // The one there is may be out of sight in a long picture.
  useLayoutEffect(() => { void frame.current?.scrollIntoView({ block: 'nearest' }) }, [])

  const point = (e: React.PointerEvent): Point & { scale: number } => {
    const r = area.current!.getBoundingClientRect(), scale = width / r.width
    return { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * scale, scale }
  }
  const start = (e: React.PointerEvent) => {
    if (!e.isPrimary || e.button) return
    const p = point(e), min = MIN * p.scale, corner = CORNERS[Number((e.target as HTMLElement).dataset.corner ?? -1)]
    // Capturing would otherwise start selecting text or dragging the picture.
    e.preventDefault()
    area.current!.setPointerCapture(e.pointerId)
    const draw = (from: Point, least: number) => (to: Point) => boxTo(from, to, size, least)
    const inside = box && p.x >= box.x && p.x <= box.x + box.side && p.y >= box.y && p.y <= box.y + box.side
    drag.current = {
      before: face,
      to: box && corner ? draw({ x: corner.left ? box.x + box.side : box.x, y: corner.up ? box.y + box.side : box.y }, min)
        : box && inside ? to => boxAt(box, { x: box.x + to.x - p.x, y: box.y + to.y - p.y }, size)
        : to => Math.max(Math.abs(to.x - p.x), Math.abs(to.y - p.y)) < min ? null : draw(p, min)(to),
    }
  }
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !e.isPrimary) return
    const next = drag.current.to(point(e))
    onChange(next ? faceOf(next, size) : drag.current.before)
  }
  const end = (e: React.PointerEvent) => { if (e.isPrimary) drag.current = null }

  const place = box ? { left: `${face[0]! * 100}%`, top: `${face[1]! * 100}%`, width: `${face[2]! * 100}%`, height: `${face[3]! * 100}%` } : undefined
  return (
    <div ref={area} data-face-frame className="absolute inset-0 touch-none select-none cursor-crosshair"
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
        {box ? <div className="absolute shadow-[0_0_0_9999px_#0008]" style={place} /> : <div className="absolute inset-0 bg-black/30" />}
      </div>
      {box && (
        <div ref={frame} data-face className="absolute cursor-move border-2 border-[#ffd24a] shadow-[0_0_0_1px_#000a,inset_0_0_0_1px_#000a]" style={place}>
          {CORNERS.map((c, i) => (
            <span key={i} data-corner={i} className={cx('absolute size-8', c.at)}>
              <span className={cx('pointer-events-none absolute size-3 rounded-full bg-[#ffd24a] border border-black/60', c.dot)} />
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
