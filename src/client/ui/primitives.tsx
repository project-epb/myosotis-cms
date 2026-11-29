import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ')
}

export function Button({ variant = 'ghost', size = 'md', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'ghost' | 'solid' | 'outline' | 'danger', size?: 'sm' | 'md' }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md transition-colors disabled:opacity-40 disabled:pointer-events-none select-none whitespace-nowrap',
        size === 'sm' ? 'h-7 px-2 text-[13px]' : 'h-8 px-3 text-sm',
        variant === 'ghost' && 'text-ink-soft hover:bg-sunken hover:text-ink',
        variant === 'solid' && 'bg-accent text-surface hover:opacity-90',
        variant === 'outline' && 'border border-line-strong text-ink-soft hover:bg-sunken',
        variant === 'danger' && 'text-danger hover:bg-sunken',
        className,
      )}
    />
  )
}

export function IconButton({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} className={cx('inline-flex items-center justify-center size-6 rounded text-muted hover:bg-sunken hover:text-ink transition-colors', className)} />
}

export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true) {
  useEffect(() => {
    if (!active) return
    const handler = (e: PointerEvent) => {
      const target = e.target as Element
      // A portaled layer (a phone popover sheet) sits outside the DOM of whatever opened it; touching it is
      // not an outside click for the editor or popover underneath.
      if (target.closest?.('[data-layer]') && !ref.current?.contains(target)) return
      if (ref.current && !ref.current.contains(target)) onOutside()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onOutside() }
    document.addEventListener('pointerdown', handler)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', handler); document.removeEventListener('keydown', key) }
  }, [ref, onOutside, active])
}

export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}

/** Anchored popover below its trigger; on phones it becomes a bottom sheet so it never runs off-screen. */
export function Popover({ open, onClose, children, className, align = 'left' }: { open: boolean, onClose: () => void, children: ReactNode, className?: string, align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null)
  const phone = useMediaQuery('(max-width: 639.98px)')
  useClickOutside(ref, onClose, open)
  if (!open) return null
  const el = (
    <div ref={ref} data-layer className={cx('absolute top-full mt-1 z-40 min-w-56 rounded-lg border border-line bg-surface shadow-lg shadow-black/5 p-1', align === 'right' ? 'right-0' : 'left-0', className,
      'motion-safe:animate-drop-in max-sm:motion-safe:animate-sheet-in max-sm:fixed max-sm:inset-x-2 max-sm:top-auto max-sm:bottom-2 max-sm:w-auto max-sm:min-w-0 max-sm:max-h-[70dvh] max-sm:overflow-y-auto max-sm:rounded-xl max-sm:shadow-2xl max-sm:p-2 max-sm:z-[60]')}>
      {children}
    </div>
  )
  // The phone sheet is fixed to the viewport, so it is portaled: inside a backdrop-blur ancestor (the sticky
  // page header) a fixed element is positioned and clipped by that ancestor. On desktop it stays anchored.
  return phone ? createPortal(el, document.body) : el
}

export function Modal({ open, onClose, children, title, wide, top }: { open: boolean, onClose: () => void, children: ReactNode, title?: string, wide?: boolean, top?: boolean }) {
  // Closes on the backdrop's own click, not a document pointerdown: closing on pointerdown unmounts the
  // modal before the click fires, and that click lands on whatever lies underneath (another file card).
  const downOnBackdrop = useRef(false)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow }
  }, [open, onClose])
  if (!open) return null
  // Portaled to body: a fixed element inside a backdrop-blur or transformed ancestor (the sticky page header)
  // is positioned and clipped by that ancestor instead of the viewport.
  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/20 dark:bg-black/50 motion-safe:animate-fade-in overflow-y-auto overscroll-contain flex flex-col items-center px-4 py-6 max-sm:px-2 max-sm:py-2"
      onPointerDown={e => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={e => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose(); downOnBackdrop.current = false }}
    >
      {/* On phones the panel fills the screen and leaves little backdrop to tap; this sits above the panel, not
          over it, because untitled modals (the page picker) start with a full-width input. */}
      {/* Centered with auto margins rather than justify-center, which would push a tall modal's top off-screen.
          `top` keeps a modal whose height changes as you type (the page picker) from jumping around. */}
      <div className={cx('w-full flex flex-col items-center pointer-events-none *:pointer-events-auto', top ? 'sm:mt-[12vh]' : 'my-auto')}>
      <button type="button" aria-label="关闭" onClick={onClose} className="sm:hidden self-end mb-2 size-9 shrink-0 rounded-full bg-surface shadow-md flex items-center justify-center text-ink-soft"><X size={18} /></button>
      <div className={cx('w-full rounded-xl border border-line bg-surface shadow-2xl shadow-black/10 motion-safe:animate-pop-in', wide ? 'max-w-3xl' : 'max-w-lg')}>
        {title && <div className="px-5 pt-4 pb-2 text-[15px] font-medium">{title}</div>}
        {children}
      </div>
      </div>
    </div>,
    document.body,
  )
}

export function OptionChip({ name, color, onRemove }: { name: string, color: string, onRemove?: () => void }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded px-1.5 py-px text-[13px] leading-5 text-ink', `opt-${color}`)}>
      {name}
      {onRemove && <button className="text-muted hover:text-ink" onClick={e => { e.stopPropagation(); onRemove() }}>×</button>}
    </span>
  )
}

/**
 * Wraps an async action so repeated clicks are ignored until it settles; `busy` drives button feedback.
 * Creating a page takes a second or two on D1, and without this every impatient click made another page.
 */
export function useOnce<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const run = async (...args: A) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try { await fn(...args) } finally { lock.current = false; setBusy(false) }
  }
  return [run, busy] as const
}

export function Spinner() {
  return <span className="inline-block size-3.5 rounded-full border-2 border-line-strong border-t-accent animate-spin" />
}

export function formatTime(ms: number) {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
