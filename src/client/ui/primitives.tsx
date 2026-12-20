import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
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

/**
 * `trigger`: the element that opened this layer. Pressing it closes the layer and swallows the click that
 * follows, so the trigger toggles instead of closing on pointerdown and reopening on click.
 */
export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true, trigger?: () => Element | null | undefined) {
  useEffect(() => {
    if (!active) return
    const handler = (e: PointerEvent) => {
      const target = e.target as Element
      // A portaled layer (a phone popover sheet) sits outside the DOM of whatever opened it; touching it is
      // not an outside click for the editor or popover underneath.
      if (target.closest?.('[data-layer]') && !ref.current?.contains(target)) return
      if (!ref.current || ref.current.contains(target)) return
      onOutside()
      if (trigger?.()?.contains(target)) {
        const swallow = (c: Event) => { c.preventDefault(); c.stopPropagation() }
        window.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 500)
      }
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onOutside() }
    document.addEventListener('pointerdown', handler)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', handler); document.removeEventListener('keydown', key) }
  }, [ref, onOutside, active, trigger])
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

// Longest exit animation in styles.css (fade-out / pop-out); a layer stays mounted this long after it closes.
const EXIT_MS = 120

/**
 * Keeps a layer mounted for its exit animation after `open` turns false. Returns whether to render it and
 * whether it is on its way out (render the exit animation, ignore input). Content is frozen while closing:
 * callers often clear the state the children read in the same update that closes the layer.
 */
export function usePresence(open: boolean, children?: ReactNode) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [leaving, setLeaving] = useState(false)
  const last = useRef(children)
  if (open) last.current = children
  const wasOpen = useRef(open)
  useLayoutEffect(() => {
    if (wasOpen.current && !open && !reduced) {
      setLeaving(true)
      const t = setTimeout(() => setLeaving(false), EXIT_MS)
      wasOpen.current = open
      return () => clearTimeout(t)
    }
    wasOpen.current = open
    setLeaving(false)
  }, [open, reduced])
  return { shown: open || leaving, closing: !open && leaving, content: open ? children : last.current }
}

/**
 * Popover anchored below its trigger (the positioned element it is rendered in).
 * On phones it is portaled and placed with fixed coordinates measured from the trigger: kept inside the
 * viewport, flipped above when there is no room below. A fixed element left in place would be clipped by a
 * backdrop-blur ancestor (the sticky page header), and an absolute one by scrolling tables.
 */
/**
 * `portal`: always placed on the body against the viewport, as on phones. For a trigger inside a container that
 * clips its overflow (the sidebar), where a popover wider than the container would be cut off.
 */
export function Popover({ open, onClose, children, className, align = 'left', portal }: { open: boolean, onClose: () => void, children: ReactNode, className?: string, align?: 'left' | 'right', portal?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const phone = useMediaQuery('(max-width: 639.98px)') || !!portal
  const [pos, setPos] = useState<{ left: number, top: number, maxHeight: number } | null>(null)
  // The popover renders inside its trigger's positioned wrapper (an anchor stands in for it when portaled).
  useClickOutside(ref, onClose, open, () => anchor.current?.parentElement)
  const { shown, closing, content } = usePresence(open, children)
  useLayoutEffect(() => {
    // While closing, keep the last position so the exit animation plays where the popover was.
    if (!open) return
    if (!phone) { setPos(null); return }
    const place = () => {
      const trigger = anchor.current?.parentElement
      const el = ref.current
      if (!trigger || !el) return
      const r = trigger.getBoundingClientRect()
      const m = 8, gap = 4
      const w = el.offsetWidth, h = el.scrollHeight
      const left = Math.min(Math.max(align === 'right' ? r.right - w : r.left, m), innerWidth - w - m)
      const below = innerHeight - r.bottom - gap - m
      const above = r.top - gap - m
      const down = h <= below || below >= above
      const maxHeight = down ? below : above
      setPos({ left, maxHeight, top: down ? r.bottom + gap : r.top - gap - Math.min(h, maxHeight) })
    }
    place()
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [open, phone, align])
  if (!shown) return null
  const box = cx('z-40 min-w-56 rounded-lg border border-line bg-surface shadow-lg shadow-black/5 p-1',
    closing ? 'pointer-events-none motion-safe:animate-drop-out' : 'motion-safe:animate-drop-in')
  if (!phone) {
    return (
      <>
        <span ref={anchor} hidden />
        <div ref={ref} data-layer className={cx('absolute top-full mt-1', box, align === 'right' ? 'right-0' : 'left-0', className)}>{content}</div>
      </>
    )
  }
  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(
        <div ref={ref} data-layer className={cx('fixed', box, className, 'z-[60] max-w-[calc(100vw-1rem)] overflow-y-auto shadow-xl')}
          style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
          {content}
        </div>,
        document.body,
      )}
    </>
  )
}

/** `closeButton={false}`: the content places its own close button (the page picker puts it beside its input). */
export function Modal({ open, onClose, children, title, wide, top, closeButton = true }: { open: boolean, onClose: () => void, children: ReactNode, title?: string, wide?: boolean, top?: boolean, closeButton?: boolean }) {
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
  const { shown, closing, content } = usePresence(open, children)
  if (!shown) return null
  // Portaled to body: a fixed element inside a backdrop-blur or transformed ancestor (the sticky page header)
  // is positioned and clipped by that ancestor instead of the viewport.
  return createPortal(
    <div
      className={cx('fixed inset-0 z-50 bg-black/20 dark:bg-black/50 overflow-y-auto overscroll-contain flex flex-col items-center px-4 py-6 max-sm:px-2 max-sm:py-2',
        // A closing modal lets clicks through to the page, so the next action does not wait for the animation.
        closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}
      data-closing={closing || undefined}
      onPointerDown={e => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={e => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose(); downOnBackdrop.current = false }}
    >
      {/* Centered with auto margins rather than justify-center, which would push a tall modal's top off-screen.
          `top` keeps a modal whose height changes as you type (the page picker) from jumping around. */}
      <div className={cx('w-full flex flex-col items-center pointer-events-none *:pointer-events-auto', top ? 'sm:mt-[12vh]' : 'my-auto')}>
      <div className={cx('relative w-full rounded-xl border border-line bg-surface shadow-2xl shadow-black/10', closing ? 'motion-safe:animate-pop-out' : 'motion-safe:animate-pop-in', wide ? 'max-w-3xl' : 'max-w-lg')}>
        {/* Every modal gets a visible close button: phones have little backdrop to tap and no Escape key. */}
        {title
          ? (
            <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-1.5">
              <div className="flex-1 min-w-0 text-[15px] font-medium truncate">{title}</div>
              <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="size-7 shrink-0"><X size={16} /></IconButton>
            </div>
          )
          : closeButton && <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="absolute top-2 right-2 z-10 size-7 bg-surface/80 backdrop-blur"><X size={16} /></IconButton>}
        {content}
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

/** A yes/no question before something that cannot be undone. Focus starts on cancel, so Enter right after opening does nothing. */
export function ConfirmModal({ open, title, children, confirmLabel, onConfirm, onClose }: {
  open: boolean, title: string, children: ReactNode, confirmLabel: string, onConfirm: () => Promise<void> | void, onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) setError('') }, [open])
  const confirm = async () => {
    setBusy(true)
    setError('')
    try { await onConfirm(); onClose() } catch (e) { setError(e instanceof Error ? e.message : '操作失败') } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="px-5 pb-4 space-y-3 text-sm">
        <div className="text-ink-soft">{children}</div>
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button autoFocus onClick={onClose}>取消</Button>
          <Button variant="danger" disabled={busy} onClick={() => void confirm()}>{busy ? '请稍候…' : confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  )
}
