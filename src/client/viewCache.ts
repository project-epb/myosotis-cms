import { api, ApiError, type ViewData } from './api'
import { onFaceSet } from './imageSizes'
import { onLive } from './live'
import { dropCopy, readCopies, VIEW, writeCopy } from './localCopy'

// First rows of embedded views (spec: 2026-12-24-page-load). Views asked for together share a request, and one
// seen this session shows at once when it comes back, so returning to a page finds its height again.

const FRESH_MS = 30_000
const MAX_VIEWS = 100
/** Rows a view starts with. */
const FIRST = 50

const views = new Map<string, { data: ViewData, at: number }>()
/** Any change to any page may show in a view: everything read before it is stale. */
let changedAt = 0
onLive(() => { changedAt = Date.now() })
onFaceSet(() => { changedAt = Date.now() })

export const cachedView = (id: string) => views.get(id)?.data ?? null
export function storeView(id: string, data: ViewData, at = Date.now()) {
  views.delete(id)
  views.set(id, { data, at })
  if (views.size > MAX_VIEWS) views.delete(views.keys().next().value!)
}
export function viewFresh(id: string) {
  const v = views.get(id)
  return !!v && v.at > changedAt && Date.now() - v.at < FRESH_MS
}

const copyKey = (id: string) => VIEW + id
/** Puts this browser's copies of views in place of those not read yet: to show, never fresh. */
export async function viewsFromCopy(ids: string[]) {
  const missing = ids.filter(id => !views.has(id))
  if (!missing.length) return
  const copies = await readCopies(missing.map(copyKey)) as (ViewData | undefined)[]
  copies.forEach((data, i) => { if (data && !views.has(missing[i])) storeView(missing[i], data, 0) })
}
/** The views a body names, as written. */
export const viewIdsIn = (md: string) => [...new Set([...md.matchAll(/::view\{[^}\n]*#([^\s}]+)/g)].map(m => m[1]))]

/** A collection page's first rows, for one of its views as filtered and sorted then. */
export interface RowsCopy { query: string, rows: ViewData['rows'], total: number, all: number }
const rowsKey = (collectionId: string, viewId: string) => `${VIEW}rows:${collectionId}:${viewId}`
export async function rowsFromCopy(collectionId: string, viewId: string, query: string) {
  const [copy] = await readCopies([rowsKey(collectionId, viewId)]) as [RowsCopy | undefined]
  return copy?.query === query ? copy : null
}
export const keepRows = (collectionId: string, viewId: string, copy: RowsCopy) => void writeCopy(rowsKey(collectionId, viewId), copy)

const inflight = new Map<string, Promise<ViewData>>()
let queue: { id: string, limit: number, resolve: (d: ViewData) => void, reject: (e: unknown) => void }[] = []

/** A view's rows, as many as were loaded before. Calls in the same moment go out in one request. */
export function fetchView(id: string): Promise<ViewData> {
  const running = inflight.get(id)
  if (running) return running
  const p = new Promise<ViewData>((resolve, reject) => {
    if (!queue.length) setTimeout(flush, 0)
    queue.push({ id, limit: Math.max(FIRST, cachedView(id)?.rows.length ?? 0), resolve, reject })
  }).finally(() => inflight.delete(id))
  inflight.set(id, p)
  return p
}

function flush() {
  const all = queue
  queue = []
  for (let i = 0; i < all.length; i += 50) {
    const part = all.slice(i, i + 50), at = Date.now()
    api<{ views: { id: string, status: number, data?: ViewData }[] }>('/api/views', { body: { views: part.map(({ id, limit }) => ({ id, limit })) } })
      .then(({ views: got }) => part.forEach((q, n) => {
        const { data, status } = got[n]
        if (!data) { if (status === 404 || status === 403) { views.delete(q.id); void dropCopy(copyKey(q.id)) } q.reject(new ApiError(status, '视图加载失败', null)); return }
        storeView(q.id, data, at)
        // A board is kept whole: with some of its cards missing its columns would be wrong.
        void writeCopy(copyKey(q.id), data.view?.type === 'board' ? data : { ...data, rows: data.rows.slice(0, FIRST) } satisfies ViewData)
        q.resolve(data)
      }))
      .catch(e => part.forEach(q => q.reject(e)))
  }
}

// ---- heights: this browser's memory of how tall each view was, to hold its place while it loads ----

const HEIGHT_KEY = 'view-heights'
const MAX_HEIGHTS = 300
let heights: Map<string, number>
try { heights = new Map(JSON.parse(localStorage.getItem(HEIGHT_KEY) ?? '[]')) } catch { heights = new Map() }
let timer: ReturnType<typeof setTimeout> | undefined

export const viewHeight = (id: string) => heights.get(id)
export function rememberHeight(id: string, px: number) {
  if (!px || heights.get(id) === px) return
  heights.delete(id)
  heights.set(id, px)
  clearTimeout(timer)
  timer = setTimeout(() => {
    heights = new Map([...heights].slice(-MAX_HEIGHTS))
    try { localStorage.setItem(HEIGHT_KEY, JSON.stringify([...heights])) } catch { /* storage off or full */ }
  }, 500)
}
