import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Fullscreen, Minimize, X } from 'lucide-react'
import { IconButton, cx, usePresence } from './primitives'
import type { useZoom } from './zoom'

// Something from a page looked at over the whole window: pictures, diagrams (spec: 2026-12-26-image-viewer).

const watch = (l: () => void) => { document.addEventListener('fullscreenchange', l); return () => document.removeEventListener('fullscreenchange', l) }
/**
 * The browser's own full screen. Always of the whole document: menus and dialogs are portaled to the body, and an
 * element alone in full screen would hide them. What asks for it covers the window by itself.
 */
export function useFullscreen() {
  const on = useSyncExternalStore(watch, () => document.fullscreenElement === document.documentElement)
  const leave = () => { if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {}) }
  const toggle = () => { if (document.fullscreenElement) leave(); else void document.documentElement.requestFullscreen?.().catch(() => {}) }
  /** iPhones have none for pages. */
  return { can: !!document.fullscreenEnabled, on, toggle, leave }
}

/** Keeps what `render` shows while it fades out, over everything else. */
export function useEnlarged<T>(value: T | null, render: (value: T, closing: boolean) => ReactNode) {
  const { shown, closing } = usePresence(value !== null)
  const last = useRef(value)
  if (value !== null) last.current = value
  return shown && last.current !== null ? createPortal(render(last.current, closing), document.body) : null
}

/** A button in the bar; it takes the colour of the text around it. */
export const TOOL = 'size-9 shrink-0 text-current/80! hover:bg-current/15! hover:text-current!'

const isTyping = (e: KeyboardEvent) => !!(e.target as Element).closest?.('input:not([type=checkbox]), textarea, select, [contenteditable="true"]')

/**
 * The layer itself: over the window, holding the focus and the keys. Escape leaves full screen first (the browser does
 * that by itself), then closes; F turns full screen on and off; + - and 0 zoom.
 */
export function Enlarged({ ref, label, dark, closing, onClose, onKey, onClick, returnTo, zoom, className, children }: {
  ref?: Ref<HTMLDivElement>
  label: string
  /** On black, whatever the theme. */
  dark?: boolean
  closing: boolean
  onClose: () => void
  /** Before the layer's own keys; true when it was for the content. */
  onKey?: (e: KeyboardEvent) => boolean | void
  onClick?: (e: React.MouseEvent) => void
  /** Where the focus goes when what had it is gone (the body was rendered again meanwhile). */
  returnTo?: () => HTMLElement | null | undefined
  zoom?: Pick<ReturnType<typeof useZoom>, 'by' | 'home'>
  className?: string
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const screen = useFullscreen()
  const keys = useRef((_: KeyboardEvent) => {})
  keys.current = e => {
    // Nothing underneath may react: the dialog it was opened from also closes on Escape.
    e.stopPropagation()
    if (e.key === 'Tab') {
      const stops = [...root.current!.querySelectorAll<HTMLElement>('a[href], button, input')], at = stops.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      stops[e.shiftKey ? (at <= 0 ? stops.length : at) - 1 : (at + 1) % stops.length]?.focus()
      return
    }
    if (onKey?.(e)) return
    if (e.key === 'Escape') (screen.on ? screen.leave : onClose)()
    if (e.altKey || e.metaKey || e.ctrlKey || isTyping(e)) return
    const key = e.key.toLowerCase()
    const run = key === 'f' && screen.can && !e.repeat ? screen.toggle
      : !zoom ? null : key === '+' || key === '=' ? () => zoom.by(1.5) : key === '-' ? () => zoom.by(1 / 1.5) : key === '0' ? () => zoom.home(true) : null
    if (run) { e.preventDefault(); run() }
  }
  const back = useRef(returnTo), leave = useRef(screen.leave)
  back.current = returnTo
  leave.current = screen.leave
  const from = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (closing) return
    from.current = document.activeElement as HTMLElement | null
    root.current?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('keydown', key, true); leave.current() }
  }, [closing])
  // Not in a layout effect: React puts the focus back to where it was before the commit, which is this layer.
  useEffect(() => closing ? undefined : () => (from.current?.isConnected ? from.current : back.current?.())?.focus({ preventScroll: true }), [closing])
  // React events bubble from a portal to what rendered it: a double click would switch the body to editing.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <div ref={el => { root.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }}
      data-layer data-enlarged role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} style={dark ? { colorScheme: 'dark' } : undefined}
      className={cx('fixed inset-0 z-[70] flex flex-col font-sans outline-none pt-[env(safe-area-inset-top)]', dark ? 'bg-black text-white' : 'bg-paper text-ink',
        closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in', className)}
      onPointerDown={stop} onMouseDown={stop} onDoubleClick={stop} onContextMenu={stop} onClick={e => { stop(e); onClick?.(e) }}>
      {children}
    </div>
  )
}

/** The strip along the top: what it is on the left, its tools, and always full screen and close. */
export function EnlargedBar({ hidden, tools, onClose, children }: { hidden?: boolean, tools?: ReactNode, onClose: () => void, children: ReactNode }) {
  const screen = useFullscreen()
  const label = screen.on ? '退出全屏 (F)' : '全屏 (F)'
  return (
    <div className={cx('relative z-10 h-13 shrink-0 flex items-center gap-3 pl-4 pr-2 max-sm:gap-2 max-sm:pl-3 max-sm:pr-1', hidden && 'hidden')}>
      {children}
      <div data-keep className="flex items-center gap-0.5 cursor-auto">
        {tools}
        {screen.can && <IconButton aria-label={label} title={label} onClick={screen.toggle} className={TOOL}>{screen.on ? <Minimize size={18} /> : <Fullscreen size={18} />}</IconButton>}
        <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className={TOOL}><X size={20} /></IconButton>
      </div>
    </div>
  )
}

/** How large it is shown, against its own size; pressed, it fits the window again. */
export function ZoomLevel({ level, onHome }: { level: number, onHome: () => void }) {
  return <button type="button" title="回到合适大小 (0)" onClick={onHome} className={cx('h-9 px-2 rounded text-[13px] tabular-nums transition-colors', 'text-current/80 hover:bg-current/15 hover:text-current')}>{Math.round(level * 100)}%</button>
}
