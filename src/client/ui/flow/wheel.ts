import { useEffect, type RefObject } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useWheelMode } from '../../prefs'
import { wheelReader } from './swipe'

/** Safari's own events for a pinch. */
type Pinch = UIEvent & { scale: number, clientX: number, clientY: number }

/**
 * What the wheel does in a canvas or graph while `active` (wheelReader). A pinch React Flow zooms by itself; Safari's
 * comes as events of its own.
 */
export function useWheel(box: RefObject<HTMLElement | null>, active: boolean, min: number, max: number) {
  const flow = useReactFlow(), mode = useWheelMode()
  useEffect(() => {
    const el = box.current
    if (!el) return
    const read = wheelReader()
    let from = 1
    const inside = (e: Event) => !!(e.target as Element).closest('.react-flow')
    const zoomTo = (zoom: number, at: { clientX: number, clientY: number }) => {
      const { left, top } = el.querySelector('.react-flow')!.getBoundingClientRect(), v = flow.getViewport()
      const next = Math.min(Math.max(zoom, min), max), k = next / v.zoom
      const x = at.clientX - left, y = at.clientY - top
      void flow.setViewport({ x: x - (x - v.x) * k, y: y - (y - v.y) * k, zoom: next })
    }
    const wheel = (e: WheelEvent) => {
      if (!active || e.ctrlKey || !inside(e) || (e.target as Element).closest('.nowheel')) return
      e.preventDefault()
      e.stopPropagation()
      const turn = read(e, mode)
      if ('factor' in turn) zoomTo(flow.getZoom() * turn.factor, e)
      else { const v = flow.getViewport(); void flow.setViewport({ ...v, x: v.x + turn.dx, y: v.y + turn.dy }) }
    }
    // Pressed, the wheel moves the canvas; on Windows the browser would start scrolling the page as well.
    const press = (e: MouseEvent) => { if (e.button === 1 && inside(e)) { e.preventDefault(); el.dataset.grip = '' } }
    const release = () => { delete el.dataset.grip }
    const start = (e: Event) => { if (inside(e)) { e.preventDefault(); from = flow.getZoom() } }
    const change = (e: Event) => { if (inside(e)) { e.preventDefault(); zoomTo(from * (e as Pinch).scale, e as Pinch) } }
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    el.addEventListener('mousedown', press, true)
    window.addEventListener('mouseup', release, true)
    window.addEventListener('blur', release)
    el.addEventListener('gesturestart', start)
    el.addEventListener('gesturechange', change)
    return () => {
      el.removeEventListener('wheel', wheel, { capture: true })
      release()
      el.removeEventListener('mousedown', press, true)
      window.removeEventListener('mouseup', release, true)
      window.removeEventListener('blur', release)
      el.removeEventListener('gesturestart', start)
      el.removeEventListener('gesturechange', change)
    }
  }, [active, mode, flow, min, max])
}
