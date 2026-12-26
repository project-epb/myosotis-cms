import { useLayoutEffect, useRef } from 'react'
import { Lock } from 'lucide-react'
import { readOnlyText } from '@/shared/read-only'
import { useReadOnly, useRefusedNote } from '../readOnly'

/**
 * Across the top of the admin while the site is read-only. Whatever else sticks to the top of the window stays below
 * it, by its height in `--myo-top`.
 */
export function ReadOnlyBanner() {
  const state = useReadOnly()
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!state) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--myo-top', `${bar.current!.offsetHeight}px`)
    const seen = new ResizeObserver(measure)
    seen.observe(bar.current!)
    measure()
    return () => { seen.disconnect(); root.style.removeProperty('--myo-top') }
  }, [!state]) // eslint-disable-line react-hooks/exhaustive-deps -- the observer follows a changed reason
  if (!state) return null
  return (
    <div ref={bar} role="status" className="sticky top-0 z-[45] flex items-center justify-center gap-2 px-4 py-1.5 text-[13px] leading-snug bg-accent-soft text-ink border-b border-accent/30">
      <Lock size={13} className="shrink-0 text-accent" />
      <span className="min-w-0 wrap-anywhere">{readOnlyText(state)}</span>
    </div>
  )
}

/** For a moment after an edit was refused, over anything that is open. */
export function RefusedNote() {
  const state = useReadOnly(), shown = useRefusedNote()
  if (!state || !shown) return null
  return (
    <div role="alert" className="fixed bottom-6 inset-x-0 z-[90] flex justify-center px-4 pointer-events-none">
      <div className="max-w-md rounded-lg border border-line bg-surface text-ink text-sm px-4 py-2.5 shadow-xl motion-safe:animate-fade-in">
        {readOnlyText(state)}刚才的操作没有生效。
      </div>
    </div>
  )
}
