// What components know of pages: useViewingPage() and usePage() of myo:context (spec: 2026-12-25-page-properties).
import { createContext, use, useCallback, useContext, useSyncExternalStore } from 'react'
import { NO_PAGE, type PageMeta } from '../shared/page-meta'
import { api, context, credential, type MyoContext } from './context'

/**
 * The page a mounted component is on, kept from when it mounted: the admin shows two pages at once (one in the
 * peek panel), and the global context only names the last one.
 */
export const ViewingPage = createContext<MyoContext['page'] | null>(null)

/** `page` once read. A reread one takes its place, so the old one shows until then. */
interface Entry { promise: Promise<PageMeta>, page?: PageMeta, failed?: boolean, /** Rereads started: only the newest counts. */ turn: number, users: Set<() => void> }
const entries = new Map<string, Entry>()

async function fetchMeta(id: string): Promise<PageMeta> {
  const res = await fetch(api(`/api/meta/${encodeURIComponent(id)}?${credential()}`), { credentials: 'same-origin' })
  const data = await res.json().catch(() => null) as (PageMeta & { error?: string }) | null
  if (!res.ok || !data) throw new Error(data?.error ?? `页面信息加载失败（${res.status}）`)
  return data
}

function entry(id: string): Entry {
  let e = entries.get(id)
  if (!e) {
    const made: Entry = { promise: fetchMeta(id), turn: 0, users: new Set() }
    // A failed one stays: dropping it here would make the waiting component ask again, forever.
    made.promise.then(page => { made.page ??= page }, () => { made.failed = true })
    entries.set(id, e = made)
  }
  return e
}

/** Lets what failed be read again. Called for each new mount. */
export function forgetFailed(): boolean {
  let any = false
  for (const [id, e] of entries) if (e.failed) any = entries.delete(id)
  return any
}

/**
 * Something in the workspace changed: every page in use is read again, and the rest are forgotten. Not just the pages
 * that changed: what a page shows also depends on its collection's schema and on the titles it links to.
 */
export function refreshPages() {
  for (const [id, e] of entries) {
    if (!e.users.size) { entries.delete(id); continue }
    const turn = ++e.turn
    fetchMeta(id).then(page => {
      if (e.turn !== turn || JSON.stringify(page) === JSON.stringify(e.page)) return
      e.page = page
      e.users.forEach(l => l())
    }, () => { /* Keeps what it has. */ })
  }
}

function useEntry(id: string | null | undefined): PageMeta {
  const subscribe = useCallback((l: () => void) => {
    if (!id) return () => {}
    const { users } = entry(id)
    users.add(l)
    return () => { users.delete(l) }
  }, [id])
  const now = useSyncExternalStore(subscribe, () => {
    if (!id) return NO_PAGE
    const e = entry(id)
    return e.page ?? e.promise
  })
  return now instanceof Promise ? use(now) : now
}

/** The page the reader is looking at, also inside an embedded component. */
export function useViewingPage(...none: []): PageMeta {
  if ((none as unknown[]).length) throw new Error('useViewingPage() 不接受参数：要读指定的页面，请用 usePage(页面ID)')
  const page = useContext(ViewingPage) ?? context().page
  // Sites hand the page over whole; the admin only names it.
  const whole = page.properties ? page : null
  const read = useEntry(whole ? null : page.id)
  return whole ?? read
}

/** Any page by id. One that is missing or not readable, or no id at all, is an empty page: its `id` is ''. */
export const usePage = (id: string | null | undefined): PageMeta => useEntry(id)
