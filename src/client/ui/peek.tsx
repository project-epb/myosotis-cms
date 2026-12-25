import { createContext, useContext, useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { getPrefs, type Prefs } from '../prefs'

/**
 * Peek: a linked page opens over the current one instead of replacing it, beside it (side) or in a centred
 * dialog (center), per the reader's `peekMode` preference; `page` navigates. The open page lives in
 * `?peek=<id>`, so the back button steps through what was open and the URL can be shared. Narrow screens always navigate.
 */
export const PEEK_PARAM = 'peek'
export const PEEK_QUERY = '(min-width: 1024px)'

export interface PeekCtx { mode: Prefs['peekMode'], close: () => void, expand: () => void }
/** Set inside the panel: pages rendered there adapt their chrome (close / open-as-page instead of breadcrumbs). */
export const PeekContext = createContext<PeekCtx | null>(null)
export const useInPeek = () => useContext(PeekContext)

export function usePeekId() {
  const [params] = useSearchParams()
  return params.get(PEEK_PARAM)
}

/**
 * Props for a link to a page met while reading (a mention, a collection member, a backlink): a plain click opens it
 * as a peek on wide screens; middle or ⌘-click opens a tab. Moving around (the sidebar, breadcrumbs, search)
 * navigates instead. Everything is read on the click: tables hold thousands of these links.
 */
export function usePageLink() {
  const navigate = useNavigate()
  return (id: string) => ({
    to: `/p/${id}`,
    onClick: (e?: React.MouseEvent) => {
      if (e && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return
      e?.preventDefault()
      if (getPrefs().peekMode === 'page' || !window.matchMedia(PEEK_QUERY).matches) return navigate(`/p/${id}`)
      const { pathname, search } = window.location
      const params = new URLSearchParams(search), open = params.get(PEEK_PARAM)
      // The page underneath is on screen already: show it alone rather than twice.
      const target = pathname === `/p/${id}` ? null : id
      if (target === open) return
      if (target) params.set(PEEK_PARAM, target)
      else params.delete(PEEK_PARAM)
      navigate({ pathname, search: params.toString() })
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
      if (!document.querySelector('[data-layer], .fixed.inset-0.z-50:not([data-peek])')) onEscape()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onEscape, active])
}
