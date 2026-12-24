import { api, type PageData, type PageExtra } from './api'
import { boot } from './boot'
import { applyIncludes } from './compose'
import { applyImageSizes } from './imageSizes'
import { onLive } from './live'
import { childrenOf, currentWorkspace, nodeOf, rememberPage } from './store'

// Pages read this session, so opening one again (or one just hovered) renders at once. In memory only: a reload
// starts empty, which spares per-user isolation and cleanup. A cached page is "fresh" for a short while after it
// was read, unless a live message says it changed; a fresh page is used as is, any other is shown and then
// revalidated (see usePageDraft).

const MAX_ENTRIES = 100
const FRESH_MS = 30_000
const HOVER_MS = 100

interface Entry { data: PageData, at: number, fresh: boolean }
const entries = new Map<string, Entry>()
const inflight = new Map<string, Promise<PageData>>()
/** Bumped when a page changes elsewhere: a read that started before it must not count as fresh. */
const changes = new Map<string, number>()

function put(id: string, data: PageData, fresh: boolean) {
  entries.delete(id)
  entries.set(id, { data, at: Date.now(), fresh })
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!)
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
  const placed = node && (node.parentId === null || childrenOf(node.parentId))
  return `?open=1${childrenOf(id) ? '' : '&kids=1'}${placed ? '' : '&chain=1'}`
}
async function readPage(id: string): Promise<{ data: PageData, extra: PageExtra }> {
  // The workspace must be known before the page shows (its links, files and includes belong to one).
  const [{ extra, ...data }] = await Promise.all([api<PageData & { extra: PageExtra }>(`/api/pages/${id}${openQuery(id)}`), boot().catch(() => {})])
  return { data, extra }
}

/** Every read of a page goes through here: it fills the cache, and concurrent reads of one page share a request. */
export function fetchPage(id: string): Promise<PageData> {
  let req = inflight.get(id)
  if (!req) {
    const mark = changes.get(id) ?? 0
    req = readPage(id)
      .then(({ data, extra }) => {
        put(id, data, (changes.get(id) ?? 0) === mark)
        // A page of another workspace is about to switch to it, which drops all of this.
        const here = data.page.workspaceId === currentWorkspace()
        rememberPage(id, data.ancestors, here ? extra : undefined)
        if (here) { applyIncludes(extra.includes); applyImageSizes(Object.keys(extra.files), extra.files, true) }
        return data
      })
      .finally(() => { if (inflight.get(id) === req) inflight.delete(id) })
    inflight.set(id, req)
  }
  return req
}

/** What this tab just saved is the page's current state. */
export function storeSaved(id: string, data: PageData) {
  put(id, data, true)
}

function changed(id: string) {
  changes.set(id, (changes.get(id) ?? 0) + 1)
  // A read already under way may predate the change; the next reader starts its own.
  inflight.delete(id)
  const e = entries.get(id)
  if (e) e.fresh = false
}

onLive(m => {
  if (m.type === 'reconnect') { for (const id of entries.keys()) changed(id); return }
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
