import { useEffect, useState, type RefObject } from 'react'

/** How far outside the visible area something may be when it starts loading. */
export const NEAR = '400px'

/**
 * The element `el` scrolls in, or null for the window. In a peek the page scrolls inside the panel, which clips a
 * target before the viewport's margin applies, so an observer needs it as its root.
 */
export function scrollRoot(el: Element): HTMLElement | null {
  let root = el.parentElement
  while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement
  return root
}

/** Whether the element has come near the visible area; stays true. `delay` waits first, for content above it to take its height. */
export function useNear(ref: RefObject<Element | null>, delay = 0) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near) return
    let io: IntersectionObserver | undefined
    const timer = setTimeout(() => {
      const el = ref.current
      if (!el) return
      io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setNear(true) }, { root: scrollRoot(el), rootMargin: NEAR })
      io.observe(el)
    }, delay)
    return () => { clearTimeout(timer); io?.disconnect() }
  }, [near, delay])
  return near
}
