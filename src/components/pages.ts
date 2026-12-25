// What components know of pages: useViewingPage() and usePage() of myo:context (spec: 2026-12-25-page-properties).
import { createContext, use, useContext, useSyncExternalStore } from 'react'
import { NO_PAGE, type PageMeta } from '../shared/page-meta'
import { api, context, credential, type MyoContext } from './context'

/**
 * The page a mounted component is on, kept from when it mounted: the admin shows two pages at once (one in the
 * peek panel), and the global context only names the last one.
 */
export const ViewingPage = createContext<MyoContext['page'] | null>(null)

/** `page` once read; a reread one replaces the entry, so the old one shows until then. */
interface Entry { promise: Promise<PageMeta>, page?: PageMeta }
const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

async function fetchMeta(id: string): Promise<PageMeta> {
  const res = await fetch(api(`/api/meta/${encodeURIComponent(id)}?${credential()}`), { credentials: 'same-origin' })
  const data = await res.json().catch(() => null) as (PageMeta & { error?: string }) | null
  if (!res.ok || !data) throw new Error(data?.error ?? `页面信息加载失败（${res.status}）`)
  return data
}

function entry(id: string): Entry {
  let e = entries.get(id)
  if (!e) {
    const made: Entry = { promise: fetchMeta(id) }
    made.promise.then(page => { made.page = page }, () => {})
    entries.set(id, e = made)
  }
  return e
}

/** Pages changed (null: any may have): those already read are read again. */
export function refreshPages(ids: string[] | null) {
  for (const id of ids ?? [...entries.keys()]) {
    const old = entries.get(id)
    if (!old) continue
    fetchMeta(id).then(page => {
      if (entries.get(id) !== old || JSON.stringify(page) === JSON.stringify(old.page)) return
      entries.set(id, { promise: Promise.resolve(page), page })
      listeners.forEach(l => l())
    }, () => { /* Keeps what it has. */ })
  }
}

const NONE: Entry = { promise: Promise.resolve(NO_PAGE), page: NO_PAGE }
function useEntry(id: string | null | undefined): PageMeta {
  const e = useSyncExternalStore(subscribe, () => id ? entry(id) : NONE)
  return e.page ?? use(e.promise)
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
