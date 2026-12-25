import { useEffect, useRef, useState } from 'react'
import { cx } from './primitives'

/**
 * Loading state that only appears once a load has taken longer than `delay`, so fast loads never flash a
 * skeleton. `reveal` fades the content in, and only when a skeleton was actually on screen before it.
 */
export function useLoading(loading: boolean, delay = 150) {
  const [late, setLate] = useState(false)
  const shown = useRef(false)
  useEffect(() => {
    if (!loading) { setLate(false); return }
    const t = setTimeout(() => { shown.current = true; setLate(true) }, delay)
    return () => clearTimeout(t)
  }, [loading, delay])
  return { skeleton: loading && late, reveal: !loading && shown.current ? 'motion-safe:animate-fade-in' : '' }
}

export function Bone({ className }: { className?: string }) {
  return <div className={cx('rounded bg-line motion-safe:animate-pulse', className)} />
}

export function PageSkeleton() {
  return (
    <div className="min-h-full" aria-busy="true">
      <div className="h-12" />
      <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-6 sm:pt-12">
        <Bone className="size-12 rounded-lg mb-5" />
        <Bone className="h-9 w-2/3 mb-4" />
        <Bone className="h-4 w-48 mb-10" />
        <div className="space-y-3">
          {['w-full', 'w-11/12', 'w-full', 'w-3/4', 'w-0', 'w-full', 'w-5/6'].map((w, i) => <Bone key={i} className={cx('h-4', w)} />)}
        </div>
      </div>
    </div>
  )
}

export function TreeSkeleton() {
  return (
    <div className="space-y-2 px-2 pt-1" aria-busy="true">
      {['w-3/4', 'w-1/2 ml-5', 'w-2/3 ml-5', 'w-3/5', 'w-1/2', 'w-2/3 ml-5', 'w-1/2'].map((w, i) => <Bone key={i} className={cx('h-5', w)} />)}
    </div>
  )
}

export function FileGridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3" aria-busy="true">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="rounded-lg border border-line bg-surface overflow-hidden">
          <Bone className="aspect-square rounded-none" />
          <div className="px-2 py-2 space-y-1.5"><Bone className="h-3 w-3/4" /><Bone className="h-2.5 w-1/2" /></div>
        </div>
      ))}
    </div>
  )
}

export function RowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y divide-line border-y border-line" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 py-3">
          <Bone className={cx('h-4', i % 2 ? 'w-1/3' : 'w-2/5')} />
          <Bone className="h-4 w-1/5 ml-auto" />
        </div>
      ))}
    </div>
  )
}

export function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden pt-3" aria-busy="true">
      {[3, 5, 2, 4].map((cards, i) => (
        <div key={i} className="w-66 shrink-0 self-start rounded-lg bg-sunken p-2 space-y-2">
          <Bone className="h-5 w-1/3 mb-3" />
          {Array.from({ length: cards }, (_, j) => <div key={j} className="rounded-md border border-line bg-surface p-3 space-y-2"><Bone className="h-4 w-2/3" /><Bone className="h-3 w-1/3" /></div>)}
        </div>
      ))}
    </div>
  )
}

export function GallerySkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3 sm:gap-4 pt-3" aria-busy="true">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="rounded-lg border border-line bg-surface overflow-hidden">
          <Bone className="aspect-[4/5] rounded-none" />
          <div className="p-3 space-y-2"><Bone className="h-4 w-2/3" /><Bone className="h-3 w-1/3" /></div>
        </div>
      ))}
    </div>
  )
}
