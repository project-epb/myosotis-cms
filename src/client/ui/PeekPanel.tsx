import { useCallback, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { PageView } from './PageRoute'
import { PEEK_PARAM, PEEK_QUERY, PeekContext, useEscape } from './peek'
import { useMediaQuery } from './primitives'

/** The side peek panel beside the main page; see peek.tsx. */
export function PeekPanel() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const id = params.get(PEEK_PARAM)
  const wide = useMediaQuery(PEEK_QUERY)
  const close = useCallback(() => setParams(prev => { const next = new URLSearchParams(prev); next.delete(PEEK_PARAM); return next }), [setParams])
  const expand = useCallback(() => { if (id) navigate(`/p/${id}`) }, [id, navigate])
  useEscape(close, !!id)
  // A peek link opened on a narrow screen (shared URL, rotated phone) shows the page itself.
  useEffect(() => { if (id && !wide) navigate(`/p/${id}`, { replace: true }) }, [id, wide, navigate])
  if (!id || !wide) return null
  return (
    <PeekContext.Provider value={{ close, expand }}>
      <aside className="peek-panel relative shrink-0 w-[min(52rem,50vw)] border-l border-line bg-paper overflow-y-auto scroll-thin motion-safe:animate-fade-in">
        <PageView key={id} id={id} />
      </aside>
    </PeekContext.Provider>
  )
}
