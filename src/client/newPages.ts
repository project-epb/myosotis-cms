import { useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import { api, ApiError, movePage, newId, type PageData } from './api'
import { dropDraft, readDraft, rebaseDraft, sendDraft } from './draft'
import { onLive } from './live'
import { currentWorkspace, landed, nodeOf, setUnsent } from './store'
import { firstSlots, isUnsent, judge, misplaced, nextToSend, placed, retryDelay, unsentBelow, type NewPage } from './newPageRules'
import { onThaw, readOnlyNow, refuseEdit } from './readOnly'
import { dropBody, sendBody } from './room'
import { contentModelOf, SYS, type Props } from '@/shared/model'

// Pages made in this browser, from the click until the server has them and what was written in them meanwhile (spec:
// 2026-12-29-write-before-created). The record of each is in IndexedDB before its request goes out. Tabs share the
// records: whichever gets the lock sends, and tells the others over a channel.

const DB = 'myo-new-pages'
/** Held for one request, or one change to a record: neither may see the other half done. */
const LOCK = 'myo-new-pages'
/** A tab the system froze keeps its lock. Taking it is safe: the server takes the same page twice for one. */
const LOCK_MS = 40_000
const SEND_MS = 20_000
/** An attempt without an answer for this long is shown; a normal one is over before. */
const LATE_MS = 2_000

let userId: string | null = null
/** The server said who is signed in: a start from this browser's copy only assumes it. */
let confirmed = false
let all = new Map<string, NewPage>()
/** Records on their way into the database, or that it did not take: known to this tab only. */
const unstored = new Set<string>()
/** Made in this tab and not sent before, so nobody has counted them yet. */
const untried = new Set<string>()
/** Made in this tab and never opened: there is nothing to look for in this browser. */
const untouched = new Set<string>()
/** Created, but what was written could not be sent yet. */
const undelivered = new Set<string>()
let signedOut = false
/** Set when signing out: nothing may be written back. */
let closed = false

let version = 0
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const emit = () => { version++; listeners.forEach(l => l()) }

/** What happened to a page an editor may have open. `created`: with its first hashes. `fields`: another editor changed them. */
export type NewPageEvent = { type: 'created', id: string, shas: Record<string, string> } | { type: 'gone' | 'changed', id: string } | { type: 'fields', id: string, from?: unknown }
const watchers = new Set<(e: NewPageEvent) => void>()
export const onNewPage = (fn: (e: NewPageEvent) => void) => { watchers.add(fn); return () => { watchers.delete(fn) } }
const tell = (e: NewPageEvent) => watchers.forEach(w => w(e))

type Message = { type: 'record', page: NewPage, again?: boolean } | { type: 'gone', id: string } | { type: 'fields', id: string }
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(DB)
const say = (m: Message) => channel?.postMessage(m)
if (channel) channel.onmessage = ({ data: m }: MessageEvent<Message>) => {
  if (m.type === 'record') { if (m.page.userId === userId) take(m.page, !!m.again) }
  else if (m.type === 'gone') { if (all.has(m.id)) drop(m.id) }
  else void refreshShown(m.id).then(() => { tell({ type: 'fields', id: m.id }); emit() })
}

// ---- the database ----

let opening: Promise<IDBDatabase> | null = null
const open = () => opening ??= new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 1)
  req.onupgradeneeded = () => req.result.createObjectStore('pages', { keyPath: 'id' })
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
async function ask<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const tx = (await open()).transaction('pages', mode)
  const req = run(tx.objectStore('pages'))
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(req.result as T); tx.onabort = tx.onerror = () => reject(tx.error) })
}
/** Without a database the record lives in this tab only. */
async function put(r: NewPage) {
  if (closed) return
  unstored.add(r.id)
  try { await ask('readwrite', s => s.put(r)); unstored.delete(r.id) } catch { /* storage off or full */ }
}
const read = async (id: string) => unstored.has(id) ? all.get(id) : ask<NewPage | undefined>('readonly', s => s.get(id)).catch(() => all.get(id))
async function remove(ids: string[]) {
  for (const id of ids) { unstored.delete(id); await ask('readwrite', s => s.delete(id)).catch(() => {}) }
}

const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
async function locked<T>(fn: () => Promise<T>): Promise<T> {
  if (!locks) return fn()
  let mine = false
  const run = () => { mine = true; return fn() }
  try { return await locks.request(LOCK, { signal: AbortSignal.timeout(LOCK_MS) }, run) as T } catch (e) {
    if (mine) throw e
    return await locks.request(LOCK, { steal: true }, run) as T
  }
}

// ---- what this tab shows ----

/** The entry the sidebar and links show for it. */
function entry(r: NewPage, shown?: { title?: string, icon?: string | null, contentModel?: PageData['ancestors'][number]['contentModel'] }) {
  const above = r.parentId ? nodeOf(r.parentId) : null, was = nodeOf(r.id)
  return {
    id: r.id, parentId: r.parentId, workspaceId: r.workspaceId, kind: r.kind, sortKey: r.id,
    title: shown?.title ?? was?.title ?? r.title, icon: shown?.icon ?? was?.icon ?? null, contentModel: shown?.contentModel ?? was?.contentModel ?? r.model ?? 'markdown',
    memberAccess: above?.memberAccess ?? 0, isPublic: above?.isPublic ?? false, access: 3, bodyLen: 0, updatedAt: 0, children: 0,
    /** Listed on its own above the tree: its parent may be gone. */
    aside: r.state === 'local',
  } as const
}
/** Its title and icon as last typed, which are in its draft. */
async function refreshShown(id: string) {
  const r = all.get(id)
  if (!isUnsent(r)) return
  const props = (await readDraft(id))?.slots.props
  if (props && isUnsent(all.get(id))) setUnsent(id, entry(all.get(id)!, { title: String(props[SYS.title] ?? ''), icon: (props[SYS.icon] as string | undefined) ?? null, contentModel: contentModelOf(props) }))
}

/** A record as it is now, from this tab or another. `again`: it was sent more than once, so it may have been counted already. */
function take(r: NewPage, again: boolean) {
  const was = all.get(r.id)
  all.set(r.id, r)
  if (isUnsent(r)) {
    setUnsent(r.id, entry(r))
    if (was?.since !== r.since) setTimeout(mind, LATE_MS + 10)
    if (!was) void refreshShown(r.id)
    else if (JSON.stringify(was) !== JSON.stringify(r)) tell({ type: 'changed', id: r.id })
  } else if (isUnsent(was)) {
    landed({ ...entry(r), sortKey: ulid() }, again)
    if (r.state === 'created') tell({ type: 'created', id: r.id, shas: r.shas! })
  }
  emit()
}
/** The record is gone: sent by another tab, or thrown away. */
function drop(id: string) {
  const was = all.get(id)
  all.delete(id); undelivered.delete(id); untouched.delete(id); untried.delete(id)
  if (isUnsent(was)) { setUnsent(id, null); tell({ type: 'gone', id }) }
  emit()
}
async function write(r: NewPage, again = false) {
  await put(r)
  take(r, again)
  say({ type: 'record', page: r, again })
}

export const newPage = (id: string) => all.get(id)
export const newPages = () => [...all.values()]
/** Any change to the records, or to what they show. */
export const useNewPages = () => { useSyncExternalStore(subscribe, () => version); return newPages() }
export const isUntouched = (id: string) => untouched.has(id)
export const opened = (id: string) => { untouched.delete(id) }
/** An unsent page's fields changed here. `from`: the editor that did it. */
export const tellFields = (id: string, from?: unknown) => { say({ type: 'fields', id }); void refreshShown(id).then(() => { tell({ type: 'fields', id, from }); emit() }) }

export type Mark = 'waiting' | 'sign-in' | 'local' | null
/** What to say about a page that is not on the server, or not all of it. A normal creation is over before it says anything. */
export function markOf(id: string): Mark {
  const r = all.get(id)
  if (r?.state === 'local') return 'local'
  if (r?.state === 'waiting' ? Date.now() - r.since < LATE_MS : !undelivered.has(id)) return null
  return signedOut ? 'sign-in' : 'waiting'
}
export const useMark = (id: string): Mark => useSyncExternalStore(subscribe, () => markOf(id))
/** The record while the server does not have the page. */
export const useUnsent = (id: string | undefined): NewPage | undefined =>
  useSyncExternalStore(subscribe, () => { const r = id ? all.get(id) : undefined; return isUnsent(r) ? r : undefined })
/** Pages with something only this browser has: signing out would lose it. */
export const unsentPages = () => newPages().filter(r => isUnsent(r) || undelivered.has(r.id))

let kept = false
/** After a while: say what is still waiting, and ask the browser not to clear it. */
function mind() {
  emit()
  if (kept || !unsentPages().some(r => markOf(r.id))) return
  kept = true
  void navigator.storage?.persist?.().catch(() => {})
}

// ---- making, moving, throwing away ----

/**
 * Makes a page that opens at once and is sent in the background. `model`: a component or style page, which opens once
 * the server has put its template in, or an empty canvas or deck. `properties`: a member's first values, by property id.
 */
export function createPageOptimistic(parentId: string | null, kind: NewPage['kind'], title = '', model?: NewPage['model'], properties?: Props, collection?: NewPage['collection']): string {
  // Nothing to open: the caller goes no further.
  if (refuseEdit()) throw new Error('read-only')
  const now = Date.now()
  // Under an unsent page it goes where that one goes, which may be another workspace.
  const above = parentId ? all.get(parentId) : undefined
  const r: NewPage = {
    id: ulid(), userId: userId!, parentId, workspaceId: (isUnsent(above) ? above.workspaceId : currentWorkspace())!, kind, model, title, properties, collection, at: now, state: 'waiting', since: now,
    ...(kind === 'collection' ? { views: [{ id: newId('v_'), name: '表格', type: 'table', filters: [], sorts: [], columns: [] }] } : {}),
  }
  untried.add(r.id)
  untouched.add(r.id)
  take(r, false)
  void put(r).then(() => { say({ type: 'record', page: r }); sendNewPages() })
  return r.id
}

/**
 * Puts an unsent page, and those under it, elsewhere and sends it again. False when the server has it by now: then it is
 * moved like any page.
 */
export const placeUnsent = (id: string, to: { parentId: string | null, workspaceId: string, collection?: NewPage['collection'] }): Promise<boolean> => locked(async () => {
  const r = await read(id)
  if (!isUnsent(r)) return false
  await write(placed(r, to, Date.now()))
  for (const b of unsentBelow(all.values(), id)) if (b.workspaceId !== to.workspaceId) await write({ ...b, workspaceId: to.workspaceId })
  return true
}).then(done => { sendNewPages(); return done })

/** Throws away an unsent page and those under it, with all that was written. False when the server has it by now. */
export const discardUnsent = (id: string): Promise<boolean> => locked(async () => {
  const r = await read(id)
  if (!isUnsent(r)) return false
  const ids = [id, ...unsentBelow(all.values(), id).map(b => b.id)]
  // An answer may have been lost, and the page be there. One under an unsent page was never sent.
  const maybe = r.state === 'waiting' && !untried.has(id) && !isUnsent(all.get(r.parentId ?? ''))
  for (const x of ids) { drop(x); say({ type: 'gone', id: x }) }
  await remove(ids)
  if (maybe) { const { title: _, properties: __, views: ___, ...rest } = r; await write({ ...rest, title: '', state: 'discarded' }) }
  for (const x of ids) { await dropDraft(x); await dropBody(r.userId, x) }
  return true
}).then(done => { sendNewPages(); return done })

/** Signing out: nobody else on this browser may read them. The bodies go with everyone's (clearBodyCopies). */
export const clearNewPages = () => locked(async () => {
  const mine = newPages()
  closed = true
  await remove(mine.map(r => r.id))
  for (const r of mine) { await dropDraft(r.id); say({ type: 'gone', id: r.id }) }
})

// ---- sending ----

let running = false, more = false, failures = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** Sends what is waiting, now. */
export function sendNewPages() {
  if (running) { more = true; return }
  void round()
}
async function round() {
  clearTimeout(timer)
  if (!confirmed || closed || readOnlyNow() || !all.size) return
  running = true
  let failed = false, stop = false
  const tried = new Set<string>()
  try {
    for (let r; !stop && (r = nextToSend(all.values(), tried));) {
      tried.add(r.id)
      const done = await send(r.id)
      failed ||= done !== 'done'
      stop = done === 'stop'
    }
    for (const r of newPages()) if (!stop && r.state === 'created' && !await deliver(r)) failed = true
  } finally { running = false }
  mind()
  if (more) { more = false; void round(); return }
  if (failed) timer = setTimeout(sendNewPages, retryDelay(++failures))
  else failures = 0
}

/** One attempt. The record is read again under the lock: another tab may have been faster, or the person changed it. */
const send = (id: string): Promise<'done' | 'wait' | 'stop'> => locked(async () => {
  const r = await read(id)
  if (!r) { drop(id); return 'done' }
  if (r.state !== 'waiting' && r.state !== 'discarded') { take(r, true); return 'done' }
  const again = !untried.delete(id)
  try {
    if (r.state === 'discarded') await unmake(id)
    else await make(r, again)
    signedOut = false
    return 'done'
  } catch (e) {
    const v = judge(e, r)
    if (v.kind === 'wait') { signedOut = !!v.signIn; return v.stop ? 'stop' : 'wait' }
    signedOut = false
    if (r.state === 'discarded') { drop(id); await remove([id]) }
    else await write({ ...r, state: 'local', reason: v.reason })
    return 'done'
  }
}).catch(() => 'wait' as const)

interface Made { id: string, parentId: string | null, workspaceId: string, shas?: Record<string, string> }
async function make(r: NewPage, again: boolean) {
  const { id, parentId, workspaceId, kind, title, model, properties, views } = r
  const made = await api<Made | null>('/api/pages', { body: { id, as: r.userId, parentId, workspaceId, kind, title, model, properties, views }, quiet: true, timeout: SEND_MS })
  // The previous deployment does not say; it is asked again until the new one answers.
  if (!made?.shas) throw new Error('no hashes in the answer')
  let at = { parentId: made.parentId, workspaceId: made.workspaceId }
  if (misplaced(r, made)) {
    try { at = await movePage(id, { parentId, workspaceId }, true) } catch (e) { if (judge(e, r).kind === 'wait') throw e }
  }
  // Before the record says created: from then on drafts are sent.
  await rebaseDraft(id, made.shas)
  await write({ ...r, parentId: at.parentId, workspaceId: at.workspaceId, state: 'created', shas: made.shas }, again)
}
/** The page was thrown away here, but the answer to an attempt was lost. */
async function unmake(id: string) {
  const ask = (query: string) => api<{ discarded: boolean }>(`/api/pages/${id}${query}`, { method: 'DELETE', quiet: true, timeout: SEND_MS })
  try { if (!(await ask('?if=blank')).discarded) await ask('') } catch (e) { if (!(e instanceof ApiError) || e.status !== 404) throw e }
  drop(id)
  await remove([id])
}

/** Held, shared, by every tab that has the page open. */
export const openLock = (id: string) => `myo-page-open:${id}`
/** What was written in a page nobody has open now; an open one is sent by its editor. False: try again later. */
async function deliver(r: NewPage): Promise<boolean> {
  const run = async (lock: Lock | null) => {
    // Its editor sends it, and says so.
    if (!lock) { undelivered.delete(r.id); return true }
    try { if (!await sendDraft(r.id) || !await sendBody(r.userId, r.id)) throw new Error('not saved') } catch { undelivered.add(r.id); return false }
    await remove([r.id])
    drop(r.id)
    say({ type: 'gone', id: r.id })
    return true
  }
  return locks ? await locks.request(openLock(r.id), { ifAvailable: true }, run) as boolean : run({} as Lock)
}

// ---- start ----

let ready: Promise<void> = Promise.resolve()
/** Called with who is signed in: `sure` once the server said so. */
export function startNewPages(user: string, sure: boolean) {
  confirmed ||= sure
  if (userId !== user) {
    for (const r of newPages()) drop(r.id)
    userId = user
    ready = ask<NewPage[]>('readonly', s => s.getAll()).catch(() => []).then(found => {
      for (const r of found) if (r.userId === userId && !all.has(r.id)) take(r, true)
      mind()
    })
  }
  if (sure) void ready.then(sendNewPages)
}
/** Its record, once those of the last visit are read. */
export async function findNewPage(id: string) {
  await ready
  return all.get(id)
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', sendNewPages)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sendNewPages() })
}
onLive(m => { if (m.type === 'reconnect') sendNewPages() })
onThaw(sendNewPages)

/** A page only this browser has, as the server would give it. Its fields are those it starts with. */
export function localPage(r: NewPage): PageData {
  const ancestors: PageData['ancestors'] = []
  for (let at = r.parentId; at && ancestors.length < 100;) { const n = nodeOf(at); if (!n) break; ancestors.unshift(n); at = n.parentId }
  return {
    page: { id: r.id, parentId: r.parentId, workspaceId: r.workspaceId, kind: r.kind, title: r.title, slug: null, memberAccess: ancestors.at(-1)?.memberAccess ?? 0, isPublic: ancestors.at(-1)?.isPublic ?? false, sortKey: r.id, latestRevId: null, createdAt: r.at, updatedAt: r.at, deletedAt: null },
    revId: null, shas: {}, slots: firstSlots(r), access: 3, ancestors, collection: r.collection ?? null, convertible: r.kind === 'page' && !r.collection, styles: [],
  }
}
/** Component and style pages open once the server has put their template in. */
export const opensLocally = (r: NewPage) => r.model !== 'tsx' && r.model !== 'css'
