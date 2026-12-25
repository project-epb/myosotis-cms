import { api, ApiError, type PageData, type PageExtra } from './api'
import { boot, bootFromCopy } from './boot'
import { applyIncludes } from './compose'
import { applyImageSizes } from './imageSizes'
import { dropCopy, readCopies, writeCopy } from './localCopy'
import { onLive } from './live'
import { canvasRefs, parseCanvas } from '@/shared/canvas'
import { contentModelOf } from '@/shared/model'
import { applyCards } from './pageCards'
import { cachedView, storeView, viewIdsIn, viewsFromCopy } from './viewCache'
import { currentWorkspace, listRead, nodeOf, rememberPage } from './store'

// Pages read this session, so opening one again (or one just hovered) renders at once. A cached page is "fresh" for a short while after it
// was read, unless a live message says it changed; a fresh page is used as is, any other is shown and then
// revalidated (see usePageDraft). The page a tab starts on comes from this browser's copy the same way.

const MAX_ENTRIES = 100
const FRESH_MS = 30_000
const HOVER_MS = 100

interface Entry { data: PageData, at: number, fresh: boolean }
interface Copy { data: PageData, extra: PageExtra }
const copyKey = (id: string) => `page:${id}`
/** What each page brought along, for its copy: a save changes the page only. */
const extras = new Map<string, PageExtra>()
const entries = new Map<string, Entry>()
const inflight = new Map<string, Promise<PageData>>()
/** Bumped when a page changes elsewhere: a read that started before it must not count as fresh. */
const changes = new Map<string, number>()

function put(id: string, data: PageData, fresh: boolean) {
  entries.delete(id)
  entries.set(id, { data, at: Date.now(), fresh })
  if (entries.size > MAX_ENTRIES) { const oldest = entries.keys().next().value!; entries.delete(oldest); extras.delete(oldest) }
}

export function cachedPage(id: string): { data: PageData, fresh: boolean } | null {
  const e = entries.get(id)
  if (!e) return null
  entries.delete(id)
  entries.set(id, e)
  return { data: e.data, fresh: e.fresh && Date.now() - e.at < FRESH_MS }
}

/** Asks for the sidebar lists this tab does not hold yet: the page's children, and those of its ancestors. */
function openQuery(id: string) {
  const node = nodeOf(id)
  const placed = node && (node.parentId === null || listRead(node.parentId))
  return `?open=1${listRead(id) ? '' : '&kids=1'}${placed ? '' : '&chain=1'}`
}
async function readPage(id: string): Promise<{ data: PageData, extra: PageExtra }> {
  // The workspace must be known before the page shows (its links, files and includes belong to one).
  const [{ extra, ...data }] = await Promise.all([api<PageData & { extra: PageExtra }>(`/api/pages/${id}${openQuery(id)}`), boot().catch(() => {})])
  return { data, extra }
}

/** `at`: when it was read; 0 for this browser's copy, which is shown but never fresh. */
function bring(id: string, data: PageData, extra: PageExtra, here: boolean, at: number) {
  if (here) {
    applyIncludes(extra.includes, [...extra.nodes, ...data.ancestors, ...extra.lists.flatMap(l => l.nodes)])
    applyImageSizes(Object.keys(extra.files), extra.files, true)
    for (const v of extra.views) if (v.data && (at || !cachedView(v.id))) storeView(v.id, v.data, at)
  }
  rememberPage(id, data.ancestors, here ? extra : undefined, !at)
  // After the tree has the pages: the answer has no card for one it did not bring, which says nothing about it.
  if (here && contentModelOf(data.slots.props) === 'canvas') applyCards(canvasRefs(parseCanvas(data.slots.main ?? '')).pages.filter(nodeOf), extra.cards)
}

/**
 * Before the first render: put this browser's copy of the page in the address, and of its workspace's shell, in
 * place, so they show at once. The requests for both are already out and replace it.
 */
export async function startFromCopy(id: string) {
  let answered = false
  fetchPage(id).then(() => { answered = true }, () => {})
  const [copy] = await readCopies([copyKey(id)]) as [Copy | undefined]
  if (!copy || answered || !await bootFromCopy(copy.data.page.workspaceId) || answered) return
  if (copy.data.page.workspaceId !== currentWorkspace()) return
  const bodies = [copy.data.slots.main ?? '', ...Object.values(copy.extra.includes).map(t => 'error' in t ? '' : t.body)]
  await viewsFromCopy(bodies.flatMap(viewIdsIn))
  if (answered) return
  extras.set(id, copy.extra)
  bring(id, copy.data, copy.extra, true, 0)
  put(id, copy.data, false)
}

/** Every read of a page goes through here: it fills the cache, and concurrent reads of one page share a request. */
export function fetchPage(id: string): Promise<PageData> {
  let req = inflight.get(id)
  if (!req) {
    const mark = changes.get(id) ?? 0, at = Date.now()
    req = readPage(id)
      .then(({ data, extra }) => {
        put(id, data, (changes.get(id) ?? 0) === mark)
        // A page of another workspace is about to switch to it, which drops all of this.
        bring(id, data, extra, data.page.workspaceId === currentWorkspace(), at)
        extras.set(id, extra)
        void writeCopy(copyKey(id), { data, extra } satisfies Copy)
        return data
      })
      .catch(e => { if (e instanceof ApiError && (e.status === 404 || e.status === 403)) void dropCopy(copyKey(id)); throw e })
      .finally(() => { if (inflight.get(id) === req) inflight.delete(id) })
    inflight.set(id, req)
  }
  return req
}

/** What this tab just saved is the page's current state. */
export function storeSaved(id: string, data: PageData) {
  put(id, data, true)
  const extra = extras.get(id)
  if (extra) void writeCopy(copyKey(id), { data, extra } satisfies Copy)
}

function changed(id: string) {
  changes.set(id, (changes.get(id) ?? 0) + 1)
  // A read already under way may predate the change; the next reader starts its own.
  inflight.delete(id)
  const e = entries.get(id)
  if (e) e.fresh = false
}

/** Something every page may inherit changed: each cached one is read again when it is next opened. */
export const staleAll = () => { for (const id of entries.keys()) changed(id) }

onLive(m => {
  if (m.type === 'reconnect') { staleAll(); return }
  if (m.type !== 'page' || !m.pageId) return
  // Our own save announcing itself: the cache already holds exactly that.
  const e = entries.get(m.pageId)
  const same = e && m.shas && Object.entries(m.shas).every(([role, sha]) => e.data.shas[role as keyof PageData['shas']] === sha)
  if (!same) changed(m.pageId)
})

function prefetch(id: string) {
  if (inflight.has(id) || cachedPage(id)?.fresh) return
  fetchPage(id).catch(() => {})
}

/**
 * Hovering a link to a page for a moment reads that page, so the click finds it fresh. One listener on the
 * document covers every kind of link (body, sidebar tree, collection rows, backlinks). Touch has no hover.
 */
export function installHoverPrefetch() {
  let link: Element | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (a === link) return
    link = a
    clearTimeout(timer)
    if (!a) return
    const url = new URL(a.href, location.href)
    const id = url.origin === location.origin ? /^\/p\/([0-9A-Z]{26})$/.exec(url.pathname)?.[1] : undefined
    if (id) timer = setTimeout(() => prefetch(id), HOVER_MS)
  }
  document.addEventListener('pointerover', over)
  return () => { document.removeEventListener('pointerover', over); clearTimeout(timer) }
}
