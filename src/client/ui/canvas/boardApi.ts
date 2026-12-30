import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Edit } from './doc'

/** What cards and lines may ask of the canvas they are on. The object stays the same while the canvas is open. */
export interface BoardApi {
  edit: Edit
  openPage: (id: string, e: React.MouseEvent) => void
  /** Start writing in a note or a group's name; null ends it. */
  write: (id: string | null) => void
  /** A note's editor has closed, its text on the canvas by now. */
  closed: (id: string) => void
  /** Tell the person what went wrong. */
  fail: (message: string) => void
}
export const BoardContext = createContext<BoardApi>(null!)
export const useBoard = () => useContext(BoardContext)

/** How long typing pauses before it is written to the page. */
export const PAUSE_MS = 800

/** A short text field's value: written after a pause and when the field goes away, following others' changes until typed in. */
export function useSlowText(value: string, write: (v: string) => void) {
  const [typed, setTyped] = useState<string | null>(null)
  const latest = useRef({ typed, write })
  latest.current = { typed, write }
  const flush = () => { const { typed: v, write: w } = latest.current; if (v !== null) { latest.current.typed = null; w(v); setTyped(null) } }
  useEffect(() => {
    if (typed === null) return
    const t = setTimeout(flush, PAUSE_MS)
    return () => clearTimeout(t)
  }, [typed])
  // A layout effect is cleaned up before the ordinary one that closes the page's room, after which writing is lost.
  useLayoutEffect(() => {
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [])
  return { value: typed ?? value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTyped(e.target.value), onBlur: flush }
}
