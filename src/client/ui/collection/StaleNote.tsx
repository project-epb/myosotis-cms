import { CloudOff } from 'lucide-react'
import { Spinner } from '../primitives'
import { StatusIcon, WARN } from '../StatusIcon'
import { useLoading } from '../skeletons'

/** `checking`: older rows are shown while the latest are read; `failed`: they could not be. */
export type Staleness = 'checking' | 'failed' | null

/** Beside an embedded view's name while its rows may be out of date (spec: 2026-12-24-view-local-copy). */
export function StaleNote({ state }: { state: Staleness }) {
  const { skeleton: late } = useLoading(state === 'checking', 300)
  if (state === 'failed') return <StatusIcon align="left" className="size-5 align-middle" icon={<CloudOff size={13} style={{ color: WARN }} />} label="没拿到最新的，这是上次看到的样子" />
  return late ? <StatusIcon align="left" className="size-5 align-middle" icon={<Spinner />} label="正在看有没有更新，先给你看上次的" /> : null
}
