import { Spinner } from '../primitives'
import { useLoading } from '../skeletons'

/** `checking`: older rows are shown while the latest are read; `failed`: they could not be. */
export type Staleness = 'checking' | 'failed' | null

/** Beside a collection's name while its rows may be out of date (spec: 2026-12-24-view-local-copy). */
export function StaleNote({ state }: { state: Staleness }) {
  const { skeleton: late } = useLoading(state === 'checking', 300)
  if (state === 'failed') return <span className="text-xs font-sans font-normal tracking-normal text-muted">显示的是上次的内容</span>
  return late ? <span className="inline-flex align-middle"><Spinner /></span> : null
}
