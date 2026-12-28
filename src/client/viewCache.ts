import { api, ApiError, type ViewData } from './api'
import { onFaceSet } from './imageSizes'
import { heardSince, onLive, type LiveMessage } from './live'
import { applyChange, appendRows, memberChange, rereadLater, type Doubt } from './liveRows'
import { dropCopy, readCopies, VIEW, writeCopy } from './localCopy'
import { meNow } from './me'
import { currentWorkspace, mayBeBelow, roleIn } from './store'
import { BOARD_ROWS } from '@/shared/board'

// First rows of embedded views (spec: 2026-12-24-page-load). Views asked for together share a request, and one
// seen this session shows at once when it comes back, so returning to a page finds its height again. Live messages are
// applied to the rows held, as on a collection page (spec: 2026-12-03-lazy-tree-and-paging, 13).

const FRESH_MS = 30_000
const MAX_VIEWS = 100
/** Rows a view starts with. */
const FIRST = 50

interface Held {
  data: ViewData, workspace: string | null
  /** When it was asked for; 0 for this browser's copy. */
  at: number
  /** Something changed that the messages do not settle. */
  stale: boolean
  /** See RowRules. */
  loose: Set<string>, appended: Set<string>
}
const views = new Map<string, Held>()
/** A change is in the database before its message arrives: counts read less than this ago may have it in them already. */
const COUNTED_MS = 10_000

/** Views on screen, and what to call when one's rows changed, or (`again`) when it has to be read again. */
const watched = new Map<string, Set<(again: boolean) => void>>()
export function watchView(id: string, fn: (again: boolean) => void) {
  const fns = watched.get(id) ?? new Set()
  watched.set(id, fns.add(fn))
  return () => { fns.delete(fn); if (!fns.size) watched.delete(id) }
}
const tell = (id: string, again: boolean) => watched.get(id)?.forEach(fn => fn(again))
const later = rereadLater(() => { for (const id of [...watched.keys()]) if (views.get(id)?.stale) tell(id, true) })

const doubted = (id: string, doubt: Doubt) => { if (watched.has(id)) later.changed(doubt) }
onLive(m => { for (const id of views.keys()) doubted(id, take(id, m)) })
onFaceSet(() => { for (const v of views.values()) v.stale = true })

/** Whether the members of `collection`, or who may see them, may have changed with something above it. */
function changedAbove(m: LiveMessage, collection: string, workspace: string | null) {
  if (!m.pageId) return true
  const own = m.pageId === collection
  if (m.type === 'page') return own || (!m.node && mayBeBelow(collection, m.pageId))
  if (!m.move || (m.move.from === undefined && m.move.to === undefined) || (m.below === 0 && !own)) return false
  const { from, to } = m.move
  return (to === undefined || m.cascaded || (from !== to && m.node?.workspaceId !== workspace)) && mayBeBelow(collection, m.pageId)
}
/** Applies a message to a view held; what is left to doubt. */
function take(id: string, m: LiveMessage): Doubt {
  const v = views.get(id)
  // This browser's copy: the read under way replaces it.
  if (!v?.at || m.type === 'code') return null
  const { data } = v, { view, schema, collection } = data
  const change = m.type === 'reconnect' || changedAbove(m, collection.id, v.workspace) ? { kind: 'unknown' as const }
    : memberChange(m, collection.id, { id: meNow()?.id, role: roleIn(v.workspace) })
  if (!change) return null
  const { list, doubt } = !view ? { list: data, doubt: 'rows' as const } : applyChange(data, change, {
    filters: view.filters ?? [], sorts: view.sorts ?? [], schema, loose: v.loose, appended: v.appended,
    max: view.type === 'board' ? BOARD_ROWS : undefined, fresh: Date.now() - v.at < COUNTED_MS,
  })
  if (doubt) v.stale = true
  if (list !== data) { v.data = { ...data, ...list }; tell(id, false) }
  return doubt
}

export const cachedView = (id: string) => views.get(id)?.data ?? null
/** `at`: when it was asked for; 0 for this browser's copy. */
export function storeView(id: string, data: ViewData, at: number) {
  views.delete(id)
  views.set(id, { data, at, workspace: currentWorkspace(), stale: false, loose: new Set(), appended: new Set() })
  if (views.size > MAX_VIEWS) views.delete(views.keys().next().value!)
  // The answer may lack what was heard since.
  for (const m of heardSince(at)) doubted(id, take(id, m))
  tell(id, false)
}
export function viewFresh(id: string) {
  const v = views.get(id)
  return !!v?.at && !v.stale && Date.now() - v.at < FRESH_MS
}

/** The next rows of a view held. */
export async function moreOfView(id: string) {
  const v = views.get(id)
  if (!v) return
  const { rows, total, all } = v.data
  // From the last row on, which has to come back: without it rows before it are gone and this page would skip some.
  // Loose rows may sort after it by now, which moves it up by as many.
  const anchor = rows.findLast(r => !v.loose.has(r.id))?.id, back = 1 + rows.filter(r => v.loose.has(r.id)).length
  const at = Date.now()
  const got = await api<ViewData>(`/api/views/${id}?offset=${Math.max(0, rows.length - back)}&limit=${FIRST + back}&total=${total}&all=${all}`)
  // Read again meanwhile: those rows are newer.
  if (views.get(id) !== v) return
  const next = appendRows(v.data.rows, got.rows, anchor)
  if (!next) { await fetchView(id); return }
  for (const r of next.slice(v.data.rows.length)) v.appended.add(r.id)
  v.data = { ...v.data, rows: next, total: Math.max(v.data.total, next.length), titles: { ...v.data.titles, ...got.titles } }
  // They were counted when they arrived; some belong among the rows only now that these are longer.
  for (const m of heardSince(at)) {
    const { total, all } = v.data, doubt = take(id, m)
    v.data = { ...v.data, total, all }
    doubted(id, doubt)
  }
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
