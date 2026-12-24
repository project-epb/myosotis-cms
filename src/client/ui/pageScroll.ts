import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'

// How long going back waits for the page to load and grow tall enough to scroll to where it was.
const RESTORE_MS = 5000
const STORE_KEY = 'page-scroll'

function storedPositions(): Map<string, number> {
  try { return new Map(JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '[]')) } catch { return new Map() }
}
/** The first entry of a tab has no key of its own, so only a reload or a return may use what was stored. */
const returning = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'navigate'

/**
 * Window scroll across routes: another page opens at the top; back, forward and reload return to where that
 * history entry was. Pages load after the navigation, too late for the browser's own restoration (and React
 * Router's), which scroll once while the page is still short. A change of the query alone (the side peek)
 * keeps the page and its position.
 */
export function usePageScroll() {
  const { key, pathname } = useLocation()
  const type = useNavigationType()
  const positions = useRef<Map<string, number>>(null)
  positions.current ??= returning() ? storedPositions() : new Map()
  const current = useRef({ key, pathname })
  const restoring = useRef(false)

  useEffect(() => {
    history.scrollRestoration = 'manual'
    // Saved while scrolling: on leaving, the next page is already in place and may have clamped the position.
    const save = () => { if (!restoring.current) positions.current!.set(current.current.key, window.scrollY) }
    const store = () => { try { sessionStorage.setItem(STORE_KEY, JSON.stringify([...positions.current!].slice(-100))) } catch { /* storage off or full */ } }
    window.addEventListener('scroll', save, { passive: true })
    window.addEventListener('pagehide', store)
    return () => { window.removeEventListener('scroll', save); window.removeEventListener('pagehide', store) }
  }, [])

  useLayoutEffect(() => {
    const prev = current.current
    current.current = { key, pathname }
    if (prev.pathname === pathname && prev.key !== key) { positions.current!.set(key, window.scrollY); return }
    const target = type === 'POP' ? positions.current!.get(key) ?? 0 : 0
    const reach = () => { window.scrollTo({ top: target, behavior: 'instant' }); return Math.abs(window.scrollY - target) <= 1 }
    if (reach()) return

    // Still loading and too short: retry each frame until it fits or the reader takes over.
    restoring.current = true
    const deadline = performance.now() + RESTORE_MS
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    let frame = 0
    const stop = () => {
      cancelAnimationFrame(frame)
      restoring.current = false
      events.forEach(e => window.removeEventListener(e, stop, true))
    }
    const step = () => { if (reach() || performance.now() > deadline) stop(); else frame = requestAnimationFrame(step) }
    events.forEach(e => window.addEventListener(e, stop, { capture: true, passive: true }))
    frame = requestAnimationFrame(step)
    return stop
  }, [key, pathname, type])
}
