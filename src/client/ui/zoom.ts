import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useWheelMode } from '../prefs'
import { wheelReader } from './flow/swipe'

/** How large the content is drawn and how far it is moved from where it lies in the page, in pixels. */
export interface View { k: number, x: number, y: number }

export interface ZoomSpec {
  /** What is zoomed. Its place in the page must not change with the view, other than by what `draw` does. */
  target: () => HTMLElement | null
  draw: (el: HTMLElement, view: View) => void
  /** The view it opens in and returns to. */
  home: () => View
  range: () => { min: number, max: number }
  /** Fingers move and pinch it; left out, they keep doing what the browser does with them. */
  touch?: boolean
  /** At home, a box that scrolls: turning the wheel is then for it. */
  scrolls?: () => boolean
  /** Zooming out ends at home, wherever it had been moved. Otherwise it may get smaller than at home, about the pointer. */
  settles?: boolean
  /** Nothing moves it now. */
  off?: boolean
}

type Point = { clientX: number, clientY: number }
type Pinch = UIEvent & Point & { scale: number }

const MOVE_MS = 150
/** Farther than this a press is a drag, and its click is not one. */
const SLOP = 4
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
const still = matchMedia('(prefers-reduced-motion: reduce)')

/** Zooms and moves something in `box`: by the wheel, a pinch, dragging, and a double click. The point under the pointer stays under it. */
export function useZoom(box: RefObject<HTMLElement | null>, spec: ZoomSpec) {
  const mode = useWheelMode()
  const now = useRef({ spec, mode })
  now.current = { spec, mode }
  const view = useRef<View | null>(null)
  /** How large it is drawn; null at home. */
  const [zoomed, setZoomed] = useState<number | null>(null)

  const zoom = useMemo(() => {
    let timer = 0
    const current = () => view.current ?? now.current.spec.home()
    const show = (next: View | null, smooth = false) => {
      const { target, draw, home } = now.current.spec, el = target()
      if (!el) return
      clearTimeout(timer)
      const eased = smooth && !still.matches
      el.style.transition = eased ? `transform ${MOVE_MS}ms ease-out, width ${MOVE_MS}ms ease-out, height ${MOVE_MS}ms ease-out` : 'none'
      if (eased) timer = window.setTimeout(() => { el.style.transition = '' }, MOVE_MS + 50)
      view.current = next
      draw(el, next ?? home())
      setZoomed(next && next.k)
    }
    /** Where it is drawn, at the end of a move under way. */
    const rect = () => { const el = now.current.spec.target()!; el.style.transition = 'none'; return el.getBoundingClientRect() }
    const to = (k: number, at?: Point, smooth?: boolean) => {
      const { range, home, settles, target } = now.current.spec
      if (!target() || !box.current) return
      const { min, max } = range(), from = current(), next = clamp(k, min, max), r = rect(), b = box.current.getBoundingClientRect()
      if (settles && next <= min) { show(null, smooth); return }
      if (settles && next < from.k) {
        const h = home(), left = (next - min) / (from.k - min)
        show({ k: next, x: h.x + (from.x - h.x) * left, y: h.y + (from.y - h.y) * left }, smooth)
        return
      }
      // Kept on the content: about a point beside it, zooming in would push it out of sight.
      const px = clamp(at?.clientX ?? b.left + b.width / 2, r.left, r.right), py = clamp(at?.clientY ?? b.top + b.height / 2, r.top, r.bottom)
      const by = next / from.k - 1
      show({ k: next, x: from.x - (px - r.left) * by, y: from.y - (py - r.top) * by }, smooth)
    }
    const move = (dx: number, dy: number, smooth?: boolean) => {
      const { settles, target } = now.current.spec
      if (!target() || !box.current || (settles && !view.current)) return
      const from = current(), r = rect(), b = box.current.getBoundingClientRect()
      // Up to its edges; from farther out, where zooming can leave it, only back.
      const within = (d: number, start: number, end: number, low: number, high: number) =>
        clamp(d, Math.min(end - start > high - low ? high - end : low - start, 0), Math.max(end - start > high - low ? low - start : high - end, 0))
      show({ k: from.k, x: from.x + within(dx, r.left, r.right, b.left, b.right), y: from.y + within(dy, r.top, r.bottom, b.top, b.bottom) }, smooth)
    }
    return {
      to, move,
      by: (factor: number, at?: Point, smooth = true) => to(current().k * factor, at, smooth),
      home: (smooth = false) => show(null, smooth),
      /** Drawn again after the room for it changed: at home it follows. */
      refit: () => { if (!view.current) show(null) },
      isHome: () => !view.current,
    }
  }, [box])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = () => !now.current.spec.off
    const read = wheelReader()
    const wheel = (e: WheelEvent) => {
      if (!on()) return
      const { mode, spec } = now.current, turn = read(e, mode)
      if (!e.ctrlKey && zoom.isHome() && spec.scrolls?.()) return
      e.preventDefault()
      if ('factor' in turn) zoom.by(turn.factor, e, false)
      else zoom.move(turn.dx, turn.dy)
    }
    const fingers = new Map<number, { x: number, y: number }>()
    let press: { x: number, y: number } | null = null, dragged = false, from = 1
    const middle = () => {
      const [a, b = a] = [...fingers.values()]
      return { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    const down = (e: PointerEvent) => {
      if (!on() || (e.pointerType === 'touch' ? !now.current.spec.touch : e.button !== 0)) return
      if (!fingers.size) { press = { x: e.clientX, y: e.clientY }; dragged = false }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    }
    const drag = (e: PointerEvent) => {
      const at = fingers.get(e.pointerId)
      if (!at) return
      if (!dragged) {
        if (fingers.size < 2 && Math.hypot(e.clientX - press!.x, e.clientY - press!.y) < SLOP) return
        dragged = true
        // Not on the press: the click of a link would go to the box.
        for (const id of fingers.keys()) try { el.setPointerCapture(id) } catch { /* lifted meanwhile */ }
        el.dataset.grip = ''
      }
      const was = middle()
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const is = middle()
      zoom.move(is.clientX - was.clientX, is.clientY - was.clientY)
      if (fingers.size > 1 && was.apart) zoom.by(is.apart / was.apart, is, false)
    }
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return
      delete el.dataset.grip
      if (!dragged) return
      const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault() }
      window.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', swallow, true))
    }
    // Safari's own events for a pinch on a trackpad. On its phones they come besides those of the fingers.
    const pinches = () => on() && !navigator.maxTouchPoints
    const start = (e: Event) => { if (pinches()) { e.preventDefault(); from = view.current?.k ?? now.current.spec.home().k } }
    const change = (e: Event) => { if (pinches()) { e.preventDefault(); zoom.to(from * (e as Pinch).scale, e as Pinch) } }
    const lift = (e: Event) => { if (on()) e.preventDefault() }
    const size = new ResizeObserver(() => zoom.refit())
    size.observe(el)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', drag)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('dragstart', lift)
    el.addEventListener('gesturestart', start)
    el.addEventListener('gesturechange', change)
    return () => {
      size.disconnect()
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', drag)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('dragstart', lift)
      el.removeEventListener('gesturestart', start)
      el.removeEventListener('gesturechange', change)
    }
  }, [box, zoom])

  return { ...zoom, zoomed }
}

