import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Bot, X } from 'lucide-react'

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
 * Calls `onOutside` on a press outside `ref` or on Escape; presses and keys in layers opened from it do not count.
 * `trigger`: the element that opened this layer. Pressing it closes the layer and swallows the click that
 * follows, so the trigger toggles instead of closing on pointerdown and reopening on click.
 */
export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true, trigger?: () => Element | null | undefined) {
  useEffect(() => {
    if (!active) return
    const handler = (e: PointerEvent) => {
      const target = e.target as Element
      if (!ref.current || ref.current.contains(target) || inOtherLayer(target, ref.current)) return
      onOutside()
      if (trigger?.()?.contains(target)) {
        const swallow = (c: Event) => { c.preventDefault(); c.stopPropagation() }
        window.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 500)
      }
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(ref.current && inOtherLayer(e.target as Element, ref.current))) onOutside() }
    document.addEventListener('pointerdown', handler)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', handler); document.removeEventListener('keydown', key) }
  }, [ref, onOutside, active, trigger])
}

/**
 * Whether `target` is in a layer (`data-layer`: popovers, their backdrops, cell editors, modals) that `owner`
 * does not live in. Layers are portaled, outside the DOM of whatever opened them, so a press or Escape in a
 * layer opened from `owner` (a dropdown in a cell editor, a page picker) is not "outside" for `owner`.
 */
export function inOtherLayer(target: Element | null, owner: Element) {
  const layer = target?.closest?.('[data-layer]')
  return !!layer && !layer.contains(owner) && !owner.contains(layer)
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
 *
 * The layer must be there in the very render that closes it: gone for one, it mounts anew for the animation, and an
 * autoFocus field in it takes the focus from the window that was opened in its place.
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
  const closing = !open && (leaving || (wasOpen.current && !reduced))
  // Not kept once gone: it may hold a secret that was shown once.
  if (!open && !closing) last.current = undefined
  return { shown: open || closing, closing, content: open ? children : last.current }
}

/**
 * Popover anchored below its trigger (the positioned element it is rendered in), portaled to the body and placed
 * with fixed coordinates measured from the trigger: kept inside the viewport, flipped above when there is no room
 * below. Left in place it would be clipped by a backdrop-blur ancestor (the sticky page header), by scrolling
 * tables and by the sidebar, and could not sit above its backdrop.
 *
 * A transparent full-screen backdrop lies under it: pressing it closes the popover and nothing else, so the press
 * never lands on what is underneath (on phones it would otherwise activate whatever is under the finger).
 * Opening another menu from an open one therefore takes two presses. Layers portaled later (a nested popover, a
 * modal, a cell editor) stack above, in the order they open.
 *
 * Transparent, not hidden, until measured: a hidden popover's autoFocus field would not take focus.
 */
export function Popover({ open, onClose, children, className, align = 'left' }: { open: boolean, onClose: () => void, children: ReactNode, className?: string, align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null)
  const anchor = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ left: number, top: number, maxHeight: number } | null>(null)
  // Escape. Pointer presses outside land on the backdrop, which closes by itself.
  useClickOutside(ref, onClose, open)
  const { shown, closing, content } = usePresence(open, children)
  useLayoutEffect(() => {
    // While closing, keep the last position so the exit animation plays where the popover was.
    if (!open) return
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
      setPos(p => {
        const top = down ? r.bottom + gap : r.top - gap - Math.min(h, maxHeight)
        return p && p.left === left && p.top === top && p.maxHeight === maxHeight ? p : { left, top, maxHeight }
      })
    }
    place()
    // Content that grows or shrinks (filter rows, search results) may need to flip or move.
    const ro = new ResizeObserver(place)
    if (ref.current) ro.observe(ref.current)
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { ro.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [open, align])
  if (!shown) return null
  // React events bubble from a portal to the popover's ancestors (a table row, a header): the backdrop's must not.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(
        <>
          {/* Closes on its own click, not on pointerdown: unmounting on pointerdown would let the click (and the
              synthetic click after a touch) fall through to the element underneath. */}
          {!closing && (
            <div data-layer aria-hidden className="fixed inset-0 z-[60]"
              onPointerDown={e => { e.preventDefault(); stop(e) }} onMouseDown={e => { e.preventDefault(); stop(e) }} onTouchStart={stop}
              onClick={e => { stop(e); onClose() }} onContextMenu={e => { e.preventDefault(); stop(e); onClose() }} />
          )}
          <div ref={ref} data-layer
            className={cx('fixed z-[60] min-w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-line bg-surface shadow-xl shadow-black/5 p-1', className,
              closing ? 'pointer-events-none motion-safe:animate-drop-out' : 'motion-safe:animate-drop-in')}
            style={pos ?? { left: 0, top: 0, opacity: 0 }}>
            {content}
          </div>
        </>,
        document.body,
      )}
    </>
  )
}

/** `closeButton={false}`: the content places its own close button (the page picker puts it beside its input). */
const TABBABLE = 'a[href], button, input, select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable], [tabindex]'
const tabbable = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(TABBABLE)]
  .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true }))

/** Dialogs holding the focus, in the order they opened: only the last one pulls it back. */
const traps: HTMLElement[] = []

/**
 * The box of a dialog that covers the page. While `active`, Tab goes round inside it; the focus enters when it opens
 * (an autoFocus field keeps it) and returns to where it was when it closes.
 *
 * What lies underneath is not made `inert`: callers put the cursor back in the editor in the same handler that closes
 * the dialog, and focus() on an inert element does nothing. Layers opened from the dialog are portaled outside it, so
 * the focus may also be in one of those.
 */
export function FocusTrap({ active, label, className, children }: { active: boolean, label?: string, className?: string, children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  // Read while rendering: by the time effects run, an autoFocus field in the dialog has the focus.
  const opener = useRef<Element | null>(null), was = useRef(false)
  if (active && !was.current) opener.current = document.activeElement
  was.current = active
  const enter = (end: boolean) => (tabbable(box.current!).at(end ? -1 : 0) ?? box.current!).focus()
  useEffect(() => {
    const el = box.current
    if (!active || !el) return
    traps.push(el)
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || traps.at(-1) !== el) return
      const at = document.activeElement, layer = at?.closest('[data-layer]')
      if (el.contains(at) || (layer && el.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING)) return
      e.preventDefault()
      enter(e.shiftKey)
    }
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      traps.splice(traps.indexOf(el), 1)
      const at = document.activeElement
      // Elsewhere already: whoever closed the dialog has moved it.
      if ((!at || at === document.body || el.contains(at)) && opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true })
    }
  }, [active])
  return (
    <>
      {/* The browser's own Tab order runs into these at either end, which also holds for radio groups and iframes. */}
      <span tabIndex={active ? 0 : -1} onFocus={() => enter(true)} />
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={cx('outline-none', className)}>{children}</div>
      <span tabIndex={active ? 0 : -1} onFocus={() => enter(false)} />
    </>
  )
}

export function Modal({ open, onClose, children, title, wide, top, closeButton = true, pinned = false }: {
  open: boolean, onClose: () => void, children: ReactNode, title?: string, wide?: boolean, top?: boolean, closeButton?: boolean
  /** Shows what cannot be shown again: only a button among the children closes it, not Escape, the backdrop or the corner. */
  pinned?: boolean
}) {
  // Closes on the backdrop's own click, not a document pointerdown: closing on pointerdown unmounts the
  // modal before the click fires, and that click lands on whatever lies underneath (another file card).
  const downOnBackdrop = useRef(false)
  const layer = useRef<HTMLDivElement>(null)
  // Read through a ref, so that listeners stay in the order the modals opened. Escape closes the last one only: those
  // below hear it first, while it is still there.
  const dismiss = useRef(onClose)
  dismiss.current = pinned ? () => {} : onClose
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && layer.current?.contains(traps.at(-1) ?? null)) dismiss.current() }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow }
  }, [open])
  const { shown, closing, content } = usePresence(open, children)
  // Frozen while closing, like the content.
  const head = useRef({ title, pinned })
  if (open) head.current = { title, pinned }
  if (!shown) return null
  const { title: heading, pinned: held } = head.current
  // Portaled to body: a fixed element inside a backdrop-blur or transformed ancestor (the sticky page header)
  // is positioned and clipped by that ancestor instead of the viewport. Same z as popovers and cell editors, so
  // layers stack in the order they open (a page picker opened from a cell editor sits above it); data-layer
  // keeps presses in it from closing the layer that opened it.
  return createPortal(
    <div ref={layer} data-layer
      className={cx('fixed inset-0 z-[60] bg-black/20 dark:bg-black/50 overflow-y-auto overscroll-contain flex flex-col items-center px-4 py-6 max-sm:px-2 max-sm:py-2',
        // A closing modal lets clicks through to the page, so the next action does not wait for the animation.
        closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}
      data-closing={closing || undefined}
      onPointerDown={e => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={e => { if (downOnBackdrop.current && e.target === e.currentTarget) dismiss.current(); downOnBackdrop.current = false }}
    >
      {/* Centered with auto margins rather than justify-center, which would push a tall modal's top off-screen.
          `top` keeps a modal whose height changes as you type (the page picker) from jumping around. */}
      <div className={cx('w-full flex flex-col items-center pointer-events-none *:pointer-events-auto', top ? 'sm:mt-[12vh]' : 'my-auto')}>
      <FocusTrap active={open} label={heading} className={cx('relative w-full rounded-xl border border-line bg-surface shadow-2xl shadow-black/10', closing ? 'motion-safe:animate-pop-out' : 'motion-safe:animate-pop-in', wide ? 'max-w-3xl' : 'max-w-lg')}>
        {/* Every modal gets a visible close button: phones have little backdrop to tap and no Escape key. */}
        {heading
          ? (
            <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-1.5">
              <div className="flex-1 min-w-0 text-[15px] leading-7 font-medium truncate">{heading}</div>
              {!held && <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="size-7 shrink-0"><X size={16} /></IconButton>}
            </div>
          )
          : closeButton && !held && <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="absolute top-2 right-2 z-10 size-7 bg-surface/80 backdrop-blur"><X size={16} /></IconButton>}
        {content}
      </FocusTrap>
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

/** Marks a change that came through a token or a connected app. */
export function BotBadge({ name, className }: { name: string, className?: string }) {
  return (
    <span title="自动程序：通过 Token 或连接的应用修改" className={cx('inline-flex items-center gap-1 px-1 rounded bg-accent-soft text-accent', className)}>
      <Bot size={10} className="shrink-0" aria-label="自动程序" />{name || '未命名'}
    </span>
  )
}

export function Spinner() {
  return <span className="inline-block size-3.5 rounded-full border-2 border-line-strong border-t-accent animate-spin" />
}

export { formatTime } from '@/shared/time'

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
