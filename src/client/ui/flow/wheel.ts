import { useEffect, type RefObject } from 'react'
import { useReactFlow } from '@xyflow/react'

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)
/** Events closer together than this are one movement, the glide after a swipe included. */
const PAUSE = 300
/** A slow turn of a wheel on a Mac reports about 4 pixels, too little to zoom by. */
const LEAST = 50

type Turn = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'> & { wheelDeltaY?: number }

/**
 * Whether two fingers on a Mac's trackpad (or a Magic Mouse) made this event. Browsers report them and a mouse wheel
 * alike, but only the fingers move by whole or half pixels: a notch of a wheel is 4.000244140625 pixels, and a faster
 * turn a multiple of that (MapLibre tells them apart by the same number). `ratio` is the device pixel ratio, which
 * undoes the page's own zoom.
 */
export function isSwipe(e: Turn, ratio: number): boolean {
  // Read before the distances: Firefox reports a wheel in lines only to those who ask for the unit first.
  if (e.deltaMode !== 0) return false
  // Shift turns a wheel sideways; without it only fingers go sideways.
  if (e.deltaX && !e.shiftKey) return true
  // Chromium also counts a wheel's notches here, 120 each; for fingers it is the distance times three.
  const notches = e.wheelDeltaY ?? 0
  if (notches && notches % 120 === 0 && Math.abs(notches + 3 * e.deltaY) > 1.5) return false
  const halves = (e.deltaY || e.deltaX) * ratio * 2
  return Math.abs(halves - Math.round(halves)) < 1e-4
}

/** Safari's own events for a pinch. */
type Pinch = UIEvent & { scale: number, clientX: number, clientY: number }

/**
 * What wheel events do in a canvas or graph while `active`: a mouse wheel zooms, two fingers on a Mac's trackpad move
 * it. A pinch arrives as a wheel with Ctrl held, which React Flow zooms by itself; Safari's comes as events of its own.
 */
export function useWheel(box: RefObject<HTMLElement | null>, active: boolean, min: number, max: number) {
  const flow = useReactFlow()
  useEffect(() => {
    const el = box.current
    if (!MAC || !el) return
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
      if (e.timeStamp - last > PAUSE) swipe = isSwipe(e, devicePixelRatio)
      last = e.timeStamp
      e.preventDefault()
      e.stopPropagation()
      if (swipe && !e.metaKey) {
        const v = flow.getViewport()
        void flow.setViewport({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY })
      } else {
        const line = e.deltaMode === 1 ? 20 : 1, d = (e.deltaY || e.deltaX) * line
        zoomTo(flow.getZoom() * 2 ** (-0.002 * (swipe ? d : Math.sign(d) * Math.max(Math.abs(d), LEAST))), e)
      }
    }
    const start = (e: Event) => { if (inside(e)) { e.preventDefault(); from = flow.getZoom() } }
    const change = (e: Event) => { if (inside(e)) { e.preventDefault(); zoomTo(from * (e as Pinch).scale, e as Pinch) } }
    el.addEventListener('wheel', wheel, { capture: true, passive: false })
    el.addEventListener('gesturestart', start)
    el.addEventListener('gesturechange', change)
    return () => {
      el.removeEventListener('wheel', wheel, { capture: true })
      el.removeEventListener('gesturestart', start)
      el.removeEventListener('gesturechange', change)
    }
  }, [active, flow, min, max])
}
