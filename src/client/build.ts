import { useSyncExternalStore } from 'react'
import { BUILD, BUILD_HEADER } from '@/shared/build'

// A page that outlived a deploy talks to a newer API with an older bundle, and once its lazy chunks are gone
// every action needing one fails. The server names its build on every API response and on the live socket;
// a mismatch asks for a reload. Imported statically: a lazily loaded check would be the first thing to break.

let outdated = false
let checking = false
const listeners = new Set<() => void>()

/**
 * Compare the server's build to this page's. A deploy reaches the API and the static files at different moments:
 * asking for a reload before the new page is being served would only load the old one and ask again.
 */
export function noticeServerBuild(server: string | null | undefined) {
  if (outdated || checking || !server || server === 'dev' || BUILD === 'dev' || server === BUILD) return
  checking = true
  void (async () => {
    for (let wait = 2000; !await newPageServed(); wait = Math.min(wait * 1.5, 15_000)) await new Promise(r => setTimeout(r, wait))
    outdated = true
    listeners.forEach(l => l())
  })()
}
/** Whether the page the server hands out now starts from another bundle than this one. */
async function newPageServed() {
  const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')?.getAttribute('src')
  if (!entry) return true
  try {
    const res = await fetch('/', { cache: 'no-store' })
    return res.ok && !(await res.text()).includes(entry)
  } catch { return false }
}
export const noticeResponse = (res: Response) => noticeServerBuild(res.headers.get(BUILD_HEADER))

export function useOutdated() {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => outdated)
}

// A lazy chunk that failed to load means a deploy only if the server says so: a dropped connection fails
// the same way. Not preventDefault(): that would hand the importer undefined instead of the error.
window.addEventListener('vite:preloadError', () => {
  fetch('/api/instance', { cache: 'no-store' }).then(noticeResponse).catch(() => {})
})
