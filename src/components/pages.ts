// What components know of pages: useViewingPage() and usePage() of myo:context (spec: 2026-12-25-page-properties).
import { createContext, use, useContext, useMemo, useSyncExternalStore } from 'react'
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

type Id = string | null | undefined

function useEntries(ids: Id[]): PageMeta[] {
  const key = JSON.stringify(ids)
  const { subscribe, read } = useMemo(() => {
    const list = JSON.parse(key) as Id[]
    let last: (PageMeta | Promise<PageMeta>)[] = []
    return {
      subscribe(l: () => void) {
        const used = list.flatMap(id => id ? [entry(id)] : [])
        used.forEach(e => e.users.add(l))
        return () => used.forEach(e => e.users.delete(l))
      },
      // The same array until one of the pages differs, as useSyncExternalStore requires.
      read() {
        const now = list.map(id => {
          if (!id) return NO_PAGE
          const e = entry(id)
          return e.page ?? e.promise
        })
        return now.length === last.length && now.every((x, i) => x === last[i]) ? last : last = now
      },
    }
  }, [key])
  // Every request is under way before the first one is waited for.
  const now = useSyncExternalStore(subscribe, read)
  // One use() per id in every render, also for pages already read: React tells the calls apart by their order alone,
  // and would hand one page's data to another.
  const first = ids.map(id => id ? use(entry(id).promise) : NO_PAGE)
  return now.some(x => x instanceof Promise) ? now.map((x, i) => x instanceof Promise ? first[i] : x) : now as PageMeta[]
}

/** The page the reader is looking at, also inside an embedded component. */
export function useViewingPage(...none: []): PageMeta {
  if ((none as unknown[]).length) throw new Error('useViewingPage() 不接受参数：要读指定的页面，请用 usePage(页面ID)')
  const page = useContext(ViewingPage) ?? context().page
  // Sites hand the page over whole; the admin only names it.
  const whole = page.properties ? page : null
  const [read] = useEntries([whole ? null : page.id])
  return whole ?? read
}

/**
 * Any page by id, or several at once, in the order asked for. One that is missing or not readable, or no id at all, is
 * an empty page: its `id` is ''.
 */
export function usePage(id: Id): PageMeta
export function usePage(ids: Id[]): PageMeta[]
export function usePage(ids: Id | Id[]): PageMeta | PageMeta[] {
  const pages = useEntries(Array.isArray(ids) ? ids : [ids])
  return Array.isArray(ids) ? pages : pages[0]
}
