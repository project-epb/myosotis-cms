import type React from 'react'

// Native HTML5 drag and drop. dataTransfer contents are unreadable during dragover, so the dragged
// item lives here; `kind` keeps sidebar drags from landing in a table and vice versa.
let dragging: { kind: string, id: string } | null = null

export function draggedId(kind: string): string | null {
  return dragging?.kind === kind ? dragging.id : null
}

export function startDrag(e: React.DragEvent, kind: string, id: string, image?: Element | null) {
  dragging = { kind, id }
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', id)
  if (image) e.dataTransfer.setDragImage(image, 12, 12)
}

export function endDrag() { dragging = null }

/** Neighbours of the drop position in `ids`, ignoring the dragged item itself. */
export function neighbours(ids: string[], dragged: string, target: string, side: 'before' | 'after') {
  const list = ids.filter(i => i !== dragged)
  const at = list.indexOf(target) + (side === 'after' ? 1 : 0)
  return { prevId: list[at - 1] ?? null, nextId: list[at] ?? null }
}

/** Move `dragged` next to `target` in a local list, matching what the server will do. */
export function reorder<T extends { id: string }>(items: T[], dragged: string, target: string, side: 'before' | 'after'): T[] {
  const item = items.find(i => i.id === dragged)
  if (!item) return items
  const rest = items.filter(i => i.id !== dragged)
  const at = rest.findIndex(i => i.id === target) + (side === 'after' ? 1 : 0)
  return [...rest.slice(0, at), item, ...rest.slice(at)]
}

// ---- touch: long-press drag ----
// Native HTML5 drag does not work with touch, so touch devices get a long press instead. Drop targets are
// elements carrying data-drop-kind / data-drop-id; each kind registers how to compute a zone and drop.

export interface TouchDropHandler {
  /** Zone for the pointer over a target, or null when that target cannot take the dragged item. */
  zone: (el: HTMLElement, x: number, y: number, dragged: string) => string | null
  over: (target: string | null, zone: string | null) => void
  drop: (dragged: string, target: string, zone: string) => void
  /** Holding the card near an edge scrolls whatever is scrollable under the finger, sideways or down. */
  edgeScroll?: boolean
}
const touchHandlers = new Map<string, TouchDropHandler>()
export function registerTouchDrop(kind: string, h: TouchDropHandler) {
  touchHandlers.set(kind, h)
  return () => { if (touchHandlers.get(kind) === h) touchHandlers.delete(kind) }
}

const LONG_PRESS_MS = 450
const MOVE_TOLERANCE = 8

const EDGE = 48, MAX_STEP = 14
const step = (at: number, from: number, to: number) => at < from + EDGE ? -MAX_STEP * Math.min(1, (from + EDGE - at) / EDGE) : at > to - EDGE ? MAX_STEP * Math.min(1, (at - to + EDGE) / EDGE) : 0
/** One frame of edge scrolling: along each axis, the innermost element under the point that can still move. */
function scrollEdges(x: number, y: number) {
  let dx = false, dy = false
  for (let el = document.elementFromPoint(x, y); el && !(dx && dy); el = el.parentElement) {
    const root = el === document.scrollingElement, css = getComputedStyle(el), r = el.getBoundingClientRect()
    if (!dx && !root && /auto|scroll/.test(css.overflowX)) { const was = el.scrollLeft; el.scrollLeft += step(x, Math.max(0, r.left), Math.min(innerWidth, r.right)); dx = el.scrollLeft !== was }
    if (!dy && (root || /auto|scroll/.test(css.overflowY))) { const was = el.scrollTop; el.scrollTop += root ? step(y, 0, innerHeight) : step(y, Math.max(0, r.top), Math.min(innerHeight, r.bottom)); dy = el.scrollTop !== was }
  }
  return dx || dy
}

/** Props for an element that can be long-pressed and dragged on touch screens. */
export function touchDragProps(kind: string, id: string, ghostOf?: () => Element | null) {
  return {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return
      const t0 = e.touches[0]
      // Heard on the element itself, not the window: touches keep going to it once it has left the page (a live
      // update took it away), and from there they no longer bubble.
      const el = e.currentTarget as HTMLElement
      const source = (ghostOf?.() ?? el) as HTMLElement
      let started = false
      let ghost: HTMLElement | null = null
      let target: { id: string, zone: string } | null = null
      const handler = () => touchHandlers.get(kind)
      const at = { x: t0.clientX, y: t0.clientY }
      let frame = 0
      const aim = () => {
        const on = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>(`[data-drop-kind="${kind}"]`)
        const h = handler()
        const zone = on && on.dataset.dropId !== id && h ? h.zone(on, at.x, at.y, id) : null
        target = on && zone ? { id: on.dataset.dropId!, zone } : null
        h?.over(target?.id ?? null, target?.zone ?? null)
      }
      const scroll = () => { if (scrollEdges(at.x, at.y)) aim(); frame = requestAnimationFrame(scroll) }

      const timer = setTimeout(() => {
        if (!el.isConnected) return finish(false)
        started = true
        dragging = { kind, id }
        navigator.vibrate?.(10)
        const r = source.getBoundingClientRect()
        ghost = source.cloneNode(true) as HTMLElement
        // A cloned select falls back to its first option.
        const picked = source.querySelectorAll('select')
        ghost.querySelectorAll('select').forEach((x, i) => { x.value = picked[i].value })
        Object.assign(ghost.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, opacity: '0.85', pointerEvents: 'none', zIndex: '100', boxShadow: '0 8px 24px rgb(0 0 0 / 0.15)', transform: 'scale(1.02)', background: 'var(--myo-surface)' })
        ghost.dataset.offsetY = String(t0.clientY - r.top)
        ghost.dataset.offsetX = String(t0.clientX - r.left)
        document.body.appendChild(ghost)
        if (handler()?.edgeScroll) frame = requestAnimationFrame(scroll)
      }, LONG_PRESS_MS)

      const move = (ev: TouchEvent) => {
        const t = ev.touches[0]
        if (!el.isConnected) return finish(false)
        if (!started) {
          // Moving before the long press completes is a scroll, not a drag.
          if (Math.hypot(t.clientX - t0.clientX, t.clientY - t0.clientY) > MOVE_TOLERANCE) finish(false)
          return
        }
        ev.preventDefault()
        if (ghost) { ghost.style.top = `${t.clientY - Number(ghost.dataset.offsetY)}px`; ghost.style.left = `${t.clientX - Number(ghost.dataset.offsetX)}px` }
        at.x = t.clientX; at.y = t.clientY
        aim()
      }
      const finish = (drop: boolean) => {
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        el.removeEventListener('touchmove', move)
        el.removeEventListener('touchend', end)
        el.removeEventListener('touchcancel', cancel)
        ghost?.remove()
        if (started) {
          const h = handler()
          h?.over(null, null)
          if (drop && target && h) h.drop(id, target.id, target.zone)
          dragging = null
          // The release would otherwise click whatever is under the finger.
          const swallow = (c: Event) => { c.preventDefault(); c.stopPropagation() }
          window.addEventListener('click', swallow, { capture: true, once: true })
          setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400)
        }
      }
      const end = () => finish(el.isConnected)
      const cancel = () => finish(false)
      el.addEventListener('touchmove', move, { passive: false })
      el.addEventListener('touchend', end)
      el.addEventListener('touchcancel', cancel)
    },
    onContextMenu: (e: React.MouseEvent) => { if (dragging) e.preventDefault() },
    style: { WebkitTouchCallout: 'none' } as React.CSSProperties,
  }
}
