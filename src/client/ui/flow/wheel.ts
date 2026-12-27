import { useEffect, type RefObject } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useWheelMode } from '../../prefs'
import { isSwipe } from './swipe'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)
/** Events closer together than this are one movement, the glide after a swipe included. */
const PAUSE = 300
/** A slow turn of a wheel on a Mac reports about 4 pixels, too little to zoom by. */
const LEAST = 50

/** Safari's own events for a pinch. */
type Pinch = UIEvent & { scale: number, clientX: number, clientY: number }

/**
 * What the wheel does in a canvas or graph. Turned while `active`: zoom, or move it, as the reader set. Unless they chose, a
 * mouse wheel zooms and two fingers on a Mac's trackpad move. A pinch arrives as a wheel with Ctrl held, which React
 * Flow zooms by itself; Safari's comes as events of its own.
 */
export function useWheel(box: RefObject<HTMLElement | null>, active: boolean, min: number, max: number) {
  const flow = useReactFlow(), mode = useWheelMode()
  useEffect(() => {
    const el = box.current
    if (!el) return
    let last = -Infinity, swipe = false, from = 1
    const inside = (e: Event) => !!(e.target as Element).closest('.react-flow')
    const zoomTo = (zoom: number, at: { clientX: number, clientY: number }) => {
      const { left, top } = el.querySelector('.react-flow')!.getBoundingClientRect(), v = flow.getViewport()
      const next = Math.min(Math.max(zoom, min), max), k = next / v.zoom
      const x = at.clientX - left, y = at.clientY - top
      void flow.setViewport({ x: x - (x - v.x) * k, y: y - (y - v.y) * k, zoom: next })
    }
    const wheel = (e: WheelEvent) => {
      if (!active || e.ctrlKey || !inside(e) || (e.target as Element).closest('.nowheel')) return
      if (e.timeStamp - last > PAUSE) swipe = MAC && isSwipe(e, devicePixelRatio)
      last = e.timeStamp
      e.preventDefault()
      e.stopPropagation()
      const line = e.deltaMode === 1 ? 20 : 1, dx = e.deltaX * line, dy = e.deltaY * line
      if (!e.metaKey && (mode === 'move' || (mode === 'auto' && swipe))) {
        // On a Mac the system itself turns the wheel sideways while Shift is held.
        const v = flow.getViewport(), side = e.shiftKey && !dx
        void flow.setViewport({ ...v, x: v.x - (side ? dy : dx), y: v.y - (side ? 0 : dy) })
      } else {
        const d = dy || dx
        zoomTo(flow.getZoom() * 2 ** (-0.002 * (MAC && !swipe ? Math.sign(d) * Math.max(Math.abs(d), LEAST) : d)), e)
      }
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
