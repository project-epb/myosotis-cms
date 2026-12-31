import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router'
import { PageView } from './PageRoute'
import { PEEK_PARAM, PEEK_QUERY, PeekContext, useEscape } from './peek'
import { cx, FocusTrap, useMediaQuery, usePresence } from './primitives'
import { usePrefs } from '../prefs'

// The side peek's share of the room the docked sidebar leaves. It depends on the screen, so it lives in this browser only.
const SHARE_KEY = 'peek-share'
const SHARE_DEFAULT = 0.5
const clampShare = (s: number) => Math.min(0.7, Math.max(0.3, s))

/** The peek beside the main page (side) or over it (center); see peek.tsx. */
export function PeekPanel() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const id = params.get(PEEK_PARAM)
  const wide = useMediaQuery(PEEK_QUERY)
  const { peekMode: mode } = usePrefs()
  const close = useCallback(() => setParams(prev => { const next = new URLSearchParams(prev); next.delete(PEEK_PARAM); return next }), [setParams])
  const expand = useCallback(() => { if (id) navigate(`/p/${id}`) }, [id, navigate])
  useEscape(close, !!id)
  // A peek URL on a narrow screen (shared link, rotated phone) or under the full-page mode shows the page itself.
  useEffect(() => { if (id && (!wide || mode === 'page')) navigate(`/p/${id}`, { replace: true }) }, [id, wide, mode, navigate])

  const active = !!id && wide && mode !== 'page'
  // The centred peek animates out, so it keeps the last page it showed while closing.
  const last = useRef(id)
  if (id) last.current = id
  const centre = usePresence(active && mode === 'center')

  const [share, setShare] = useState(() => clampShare(Number(localStorage.getItem(SHARE_KEY)) || SHARE_DEFAULT))
  const [resizing, setResizing] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!resizing) localStorage.setItem(SHARE_KEY, String(share)) }, [share, resizing])
  const resize = (e: React.PointerEvent) => {
    const row = box.current!.parentElement!, { right, width } = row.getBoundingClientRect()
    const nav = parseFloat(getComputedStyle(row).getPropertyValue('--nav-width')) || 0
    setShare(clampShare((right - e.clientX) / (width - nav)))
  }

  if (active && mode === 'side') {
    return (
      <PeekContext.Provider value={{ mode, close, expand }}>
        {/* The width follows the sidebar's own transition, so the divider and the page move together. */}
        <div ref={box} style={{ width: `max(20rem, (100% - var(--nav-width, 0px)) * ${share})` }}
          className={cx('sticky top-(--myo-top,0px) h-[calc(100dvh-var(--myo-top,0px))] shrink-0 border-l border-line bg-paper motion-safe:animate-fade-in', !resizing && 'transition-[width] duration-200 ease-out')}>
          <aside className="peek-panel size-full overflow-y-auto overscroll-contain scroll-thin">
            <PageView key={id} id={id!} />
          </aside>
          <div title="拖动调整宽度，双击恢复对半" onDoubleClick={() => setShare(SHARE_DEFAULT)}
            onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setResizing(true) }}
            onPointerMove={e => { if (resizing) resize(e) }} onLostPointerCapture={() => setResizing(false)}
            className={cx('absolute inset-y-0 -left-1 z-30 w-2 cursor-col-resize touch-none hover:bg-accent/30', resizing && 'bg-accent/40')} />
        </div>
      </PeekContext.Provider>
    )
  }
  if (!centre.shown || !last.current) return null
  return createPortal(
    <PeekContext.Provider value={{ mode: 'center', close, expand }}>
      <div data-peek onClick={e => { if (e.target === e.currentTarget) close() }}
        className={cx('fixed inset-0 z-50 bg-black/20 dark:bg-black/50 flex justify-center items-start pt-[4vh]',
          centre.closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}>
        <FocusTrap active={!centre.closing} className={cx('peek-panel w-[min(62rem,calc(100vw-4rem))] h-[92vh] rounded-xl border border-line bg-paper shadow-2xl overflow-y-auto overscroll-contain scroll-thin',
          centre.closing ? 'motion-safe:animate-pop-out' : 'motion-safe:animate-pop-in')}>
          <PageView key={last.current} id={last.current} />
        </FocusTrap>
      </div>
    </PeekContext.Provider>,
    document.body,
  )
}
