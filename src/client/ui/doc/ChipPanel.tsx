import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export const area = 'w-full rounded-md border border-line bg-surface px-2.5 text-sm outline-none focus:border-accent'
export const field = `${area} h-8`

/**
 * The panel of something clicked in the editor, under it (above when there is no room below) and following it. A
 * full-screen layer underneath takes the next tap outside, which leaves the panel as Escape does.
 */
export function ChipPanel({ at, label, onLeave, children }: {
  /** What was clicked; another one starts over. */
  at: { rect: () => { left: number, top: number, bottom: number } | null }
  label: string
  onLeave: () => void
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number, top: number } | null>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const place = () => {
      const r = at.rect()
      if (!r) return
      const m = 8, gap = 4, w = el.offsetWidth, h = el.offsetHeight
      const left = Math.min(Math.max(r.left, m), innerWidth - w - m)
      const top = r.bottom + gap + h <= innerHeight - m || r.top - gap - h < m ? Math.min(r.bottom + gap, Math.max(m, innerHeight - m - h)) : Math.max(m, r.top - gap - h)
      setPos({ left, top })
    }
    place()
    const size = new ResizeObserver(place)
    size.observe(el)
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { size.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [at])

  const leave = useRef(onLeave)
  leave.current = onLeave
  // Selecting text in a field may end outside the panel; the browser reports that as a click out there.
  const pressedOutside = useRef(false)
  useEffect(() => {
    // Not while an input method is composing: there Escape drops what is being composed.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); leave.current() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [])

  return createPortal(
    <div data-layer className="fixed inset-0 z-[60]" onMouseDown={e => { pressedOutside.current = e.target === e.currentTarget }}
      onClick={e => { if (e.target === e.currentTarget && pressedOutside.current) leave.current() }}>
      <div ref={box} role="dialog" aria-label={label} className="fixed w-80 max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-auto rounded-lg border border-line bg-surface shadow-xl shadow-black/10 motion-safe:animate-drop-in"
        style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
        {children}
      </div>
    </div>,
    document.body,
  )
}
