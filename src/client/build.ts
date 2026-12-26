import { useSyncExternalStore } from 'react'
import { BUILD, BUILD_HEADER } from '@/shared/build'
import { noticeReadOnly } from './readOnly'

// A page that outlived a deploy talks to a newer API with an older bundle, and once its lazy chunks are gone
// every action needing one fails. The server names its build on every API response and on the live socket;
// a mismatch asks for a reload. Imported statically: a lazily loaded check would be the first thing to break.

let outdated = false
const listeners = new Set<() => void>()

/** Compare the server's build to this page's. */
export function noticeServerBuild(server: string | null | undefined) {
  if (outdated || !server || server === 'dev' || BUILD === 'dev' || server === BUILD) return
  outdated = true
  listeners.forEach(l => l())
}
/** What every API answer says about the deployment that gave it. */
export const noticeResponse = (res: Response) => { noticeServerBuild(res.headers.get(BUILD_HEADER)); noticeReadOnly(res) }

export function useOutdated() {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => outdated)
}

// A lazy chunk that failed to load means a deploy only if the server says so: a dropped connection fails
// the same way. Not preventDefault(): that would hand the importer undefined instead of the error.
window.addEventListener('vite:preloadError', () => {
  fetch('/api/instance', { cache: 'no-store' }).then(noticeResponse).catch(() => {})
})
