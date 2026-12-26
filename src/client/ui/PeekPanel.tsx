import { useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router'
import { PageView } from './PageRoute'
import { PEEK_PARAM, PEEK_QUERY, PeekContext, useEscape } from './peek'
import { cx, useMediaQuery, usePresence } from './primitives'
import { usePrefs } from '../prefs'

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

  if (active && mode === 'side') {
    return (
      <PeekContext.Provider value={{ mode, close, expand }}>
        <aside className="peek-panel sticky top-(--myo-top,0px) h-[calc(100dvh-var(--myo-top,0px))] shrink-0 w-[min(52rem,50vw)] border-l border-line bg-paper overflow-y-auto overscroll-contain scroll-thin motion-safe:animate-fade-in">
          <PageView key={id} id={id!} />
        </aside>
      </PeekContext.Provider>
    )
  }
  if (!centre.shown || !last.current) return null
  return createPortal(
    <PeekContext.Provider value={{ mode: 'center', close, expand }}>
      <div data-peek onClick={e => { if (e.target === e.currentTarget) close() }}
        className={cx('fixed inset-0 z-50 bg-black/20 dark:bg-black/50 flex justify-center items-start pt-[4vh]',
          centre.closing ? 'pointer-events-none motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in')}>
        <div className={cx('peek-panel w-[min(62rem,calc(100vw-4rem))] h-[92vh] rounded-xl border border-line bg-paper shadow-2xl overflow-y-auto overscroll-contain scroll-thin',
          centre.closing ? 'motion-safe:animate-pop-out' : 'motion-safe:animate-pop-in')}>
          <PageView key={last.current} id={last.current} />
        </div>
      </div>
    </PeekContext.Provider>,
    document.body,
  )
}
