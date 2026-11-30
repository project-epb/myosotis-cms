import { createContext, useContext, useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { useMediaQuery } from './primitives'

/**
 * Side peek: a collection member opens in a panel beside the page (Notion's side peek) instead of replacing it.
 * The open member lives in `?peek=<id>`, so the back button closes it and the URL can be shared.
 * Narrow screens have no room for two pages and navigate instead.
 */
export const PEEK_PARAM = 'peek'
export const PEEK_QUERY = '(min-width: 1024px)'

export interface PeekCtx { close: () => void, expand: () => void }
/** Set inside the panel: pages rendered there adapt their chrome (close / open-as-page instead of breadcrumbs). */
export const PeekContext = createContext<PeekCtx | null>(null)
export const useInPeek = () => useContext(PeekContext)

export function usePeekId() {
  const [params] = useSearchParams()
  return params.get(PEEK_PARAM)
}

/** Props for a link to a collection member: a plain click peeks on wide screens; middle or ⌘-click opens a tab. */
export function useMemberLink() {
  const [, setParams] = useSearchParams()
  const wide = useMediaQuery(PEEK_QUERY)
  const inPeek = useInPeek()
  return (id: string) => ({
    to: `/p/${id}`,
    onClick: (e: React.MouseEvent) => {
      if (!wide || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      // Opening another member from inside the panel swaps it rather than stacking history entries.
      setParams(prev => { const next = new URLSearchParams(prev); next.set(PEEK_PARAM, id); return next }, { replace: !!inPeek })
    },
  })
}

export function useEscape(onEscape: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Escape in a field or the editor belongs to them (closing completions, leaving a cell).
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, .cm-editor, [contenteditable]')) return
      // Dialogs and popovers handle their own Escape first.
      if (!document.querySelector('[data-layer], .fixed.inset-0.z-50')) onEscape()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onEscape, active])
}
