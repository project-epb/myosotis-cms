import { CloudOff } from 'lucide-react'
import { Spinner } from '../primitives'
import { StatusIcon, WARN } from '../StatusIcon'
import { useLoading } from '../skeletons'

/** `checking`: older rows are shown while the latest are read; `failed`: they could not be. */
export type Staleness = 'checking' | 'failed' | null

/** Beside an embedded view's name while its rows may be out of date (spec: 2026-12-24-view-local-copy). */
export function StaleNote({ state }: { state: Staleness }) {
  const { skeleton: late } = useLoading(state === 'checking', 300)
  if (state === 'failed') return <StatusIcon align="left" className="size-5 align-middle" icon={<CloudOff size={13} style={{ color: WARN }} />} label="没能取到最新内容，显示的是上次读取的" />
  return late ? <StatusIcon align="left" className="size-5 align-middle" icon={<Spinner />} label="正在获取最新内容，现在显示的是上次读取的" /> : null
}
