import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, refusedReadOnly, type PageData, type SaveResult, type SlotShas } from './api'
import type { SlotRole, SlotsPayload } from '@/shared/model'
import { pendingCreate } from './store'
import { onLive } from './live'
import { readOnlyNow, refuseEdit } from './readOnly'
import { cachedPage, fetchPage, storeSaved } from './pageCache'

// Autosave of a page's fields (props, and a collection's schema and views) with a local safety net: unsent
// edits sit in IndexedDB until the server accepts them, so a dropped connection or a closed tab loses nothing.
// Every save names the content it was based on; the server answers 409 when that is stale, and the user picks
// a side — never a silent overwrite. The body is not here: it is edited live in the page's room (room.ts).
// A page read earlier this session opens from the cache (pageCache.ts) at once. Unless that copy is fresh it is
// revalidated, and edits made meanwhile wait: they are then reconciled exactly like a recovered draft.

/** `owner`: the tab that wrote it. Tabs share IndexedDB, and only the writer may send its draft. */
interface Pending { pageId: string, base: SlotShas, slots: SlotsPayload, at: number, owner?: string }

// Each tab holds a lock named after itself for its whole life: a draft whose owner's lock is gone was left
// by a closed or crashed tab and may be recovered; one whose owner still runs is that tab's business.
const TAB_ID = crypto.randomUUID()
const ownerLock = (id: string) => `draft-owner:${id}`
void navigator.locks?.request(ownerLock(TAB_ID), () => new Promise(() => {}))
async function ownerAlive(owner: string | undefined) {
  if (!owner || owner === TAB_ID || !navigator.locks) return false
  const { held } = await navigator.locks.query()
  return !!held?.some(l => l.name === ownerLock(owner))
}
/** This tab's draft of a page, or a dead tab's; never a draft another open tab is still writing. */
async function adoptable(pageId: string) {
  const p = await idbGet(pageId).catch(() => undefined)
  return p && !(await ownerAlive(p.owner)) ? p : undefined
}
/** Whether this browser, in any tab, holds changes to the page's fields the server has not accepted. */
export const hasUnsavedFields = async (pageId: string) => !!await idbGet(pageId)
/** Drop the page's draft unless another open tab owns it. */
async function idbDeleteOwn(pageId: string) {
  if (await adoptable(pageId)) await idbDelete(pageId)
}
/** Roles other than the body, which the room owns. */
const fieldShas = (shas: Record<string, string> | undefined) => Object.entries(shas ?? {}).filter(([role]) => role !== 'main')

let dbPromise: Promise<IDBDatabase> | null = null
function idb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    // The product's former name; renaming the database would lose drafts saved before an upgrade.
    const req = indexedDB.open('sili', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('pending', { keyPath: 'pageId' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}
async function idbGet(pageId: string): Promise<Pending | undefined> {
  const db = await idb()
  return new Promise((resolve, reject) => {
    const req = db.transaction('pending').objectStore('pending').get(pageId)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function idbPut(p: Pending) {
  const db = await idb()
  db.transaction('pending', 'readwrite').objectStore('pending').put(p)
}
async function idbDelete(pageId: string) {
  const db = await idb()
  db.transaction('pending', 'readwrite').objectStore('pending').delete(pageId)
}

export type SaveStatus = 'loading' | 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict' | 'error'

export interface Conflict { server: PageData, mine: SlotsPayload }

const DEBOUNCE_MS = 1200
const HELD = '网站暂时只读，刚才的改动还没有保存。它们留在这台设备上，恢复编辑后会自动保存。'

export function usePageDraft(pageId: string) {
  // The first render already shows a cached copy, so a page opened again never flashes the skeleton.
  const [data, setData] = useState<PageData | null>(() => cachedPage(pageId)?.data ?? null)
  const [draft, setDraft] = useState<SlotsPayload>(() => ({ ...cachedPage(pageId)?.data.slots }))
  const [status, setStatus] = useState<SaveStatus>('loading')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [notFound, setNotFound] = useState(false)

  const base = useRef<SlotShas>({})
  const dirty = useRef<Set<SlotRole>>(new Set())
  const draftRef = useRef<SlotsPayload>({})
  const version = useRef(0)
  const inFlight = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Showing a cached copy whose freshness is not yet known: saves wait until the server's version is in. */
  const validating = useRef(false)
  const dataRef = useRef(data)
  dataRef.current = data

  const persistPending = useCallback(() => {
    if (!dirty.current.size) return idbDeleteOwn(pageId)
    const slots: SlotsPayload = {}
    const pbase: SlotShas = {}
    for (const role of dirty.current) {
      (slots as Record<string, unknown>)[role] = draftRef.current[role]
      pbase[role] = base.current[role]
    }
    return idbPut({ pageId, base: pbase, slots, at: Date.now(), owner: TAB_ID })
  }, [pageId])

  const save = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (inFlight.current || validating.current || !dirty.current.size) return
    if (!navigator.onLine) { setStatus('offline'); return }
    if (readOnlyNow()) { setError(HELD); setStatus('error'); return }
    inFlight.current = true
    setStatus('saving')
    const roles = [...dirty.current]
    const sentVersion = version.current
    const slots: SlotsPayload = {}
    const sentBase: SlotShas = {}
    for (const role of roles) { (slots as Record<string, unknown>)[role] = draftRef.current[role]; sentBase[role] = base.current[role] }
    try {
      const res = await api<SaveResult>(`/api/pages/${pageId}`, { method: 'PUT', body: { base: sentBase, slots } })
      base.current = { ...base.current, ...res.shas }
      knownRev.current = res.revId
      const shown = dataRef.current
      if (shown) storeSaved(pageId, { ...shown, revId: res.revId, shas: { ...shown.shas, ...res.shas }, slots: { ...shown.slots, ...draftRef.current } })
      const held = heldRemote.current
      heldRemote.current = null
      const heldIsOurs = held?.shas && fieldShas(held.shas).every(([role, sha]) => base.current[role as SlotRole] === sha)
      if (held && !heldIsOurs) remoteRef.current = held.source ?? 'web'
      // Someone else changed other parts meanwhile and our save went through: fetch theirs too.
      if (remoteRef.current && !dirty.current.size && version.current === sentVersion) { remoteRef.current = null; setRemote(null); setTimeout(() => void load(), 0) }
      else if (remoteRef.current) setRemote(remoteRef.current)
      // Edits typed while the request was in flight stay dirty and go out next round.
      if (version.current === sentVersion) dirty.current.clear()
      await persistPending()
      setError('')
      setStatus(dirty.current.size ? 'dirty' : 'saved')
      if (dirty.current.size) timer.current = setTimeout(() => void save(), DEBOUNCE_MS)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.body?.conflict) {
        const server = await fetchPage(pageId)
        setConflict({ server, mine: slots })
        setStatus('conflict')
      } else if (err instanceof ApiError) {
        setError(refusedReadOnly(err) ? HELD : err.message)
        setStatus('error')
      } else {
        setStatus('offline')
      }
    } finally {
      inFlight.current = false
    }
  }, [pageId, persistPending])

  const load = useCallback(async () => {
    setStatus('loading')
    setConflict(null)
    setNotFound(false)
    const cached = cachedPage(pageId)
    if (cached && !dirty.current.size) {
      base.current = { ...cached.data.shas }
      draftRef.current = { ...cached.data.slots }
      setDraft(draftRef.current)
      setData(cached.data)
    }
    let server: PageData
    if (cached?.fresh) server = cached.data
    else {
      validating.current = !!cached
      try {
        await pendingCreate(pageId)
        server = await fetchPage(pageId)
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) { validating.current = false; setNotFound(true) }
        // A cached copy stays on screen; its edits wait for the next load (coming online retries).
        setStatus(cached && !(err instanceof ApiError) ? 'offline' : 'error')
        return
      }
      validating.current = false
    }
    // Edits typed on the cached copy are a draft based on it, reconciled like one recovered from IndexedDB.
    const typed: Pending | undefined = dirty.current.size ? { pageId, base: {}, slots: {}, at: Date.now() } : undefined
    for (const role of dirty.current) { (typed!.slots as Record<string, unknown>)[role] = draftRef.current[role]; typed!.base[role] = base.current[role] }
    base.current = { ...server.shas }
    dirty.current = new Set()
    let next: SlotsPayload = { ...server.slots }
    const stored = await adoptable(pageId)
    const pending = stored || typed ? { pageId, at: Date.now(), base: { ...stored?.base, ...typed?.base }, slots: { ...stored?.slots, ...typed?.slots } } : undefined
    if (pending) {
      const stale = (Object.keys(pending.slots) as SlotRole[]).some(r => (pending.base[r] ?? null) !== (server.shas[r] ?? null))
      if (stale) {
        setConflict({ server, mine: pending.slots })
        draftRef.current = next
        setDraft(next)
        setData(server)
        setStatus('conflict')
        return
      }
      next = { ...next, ...pending.slots }
      for (const r of Object.keys(pending.slots) as SlotRole[]) dirty.current.add(r)
    }
    draftRef.current = next
    // Data and draft land in the same render: consumers must never see a page with an empty draft.
    setDraft(next)
    setData(server)
    knownRev.current = server.revId
    setStatus(dirty.current.size ? 'dirty' : 'saved')
    if (dirty.current.size) void save()
  }, [pageId, save])

  useEffect(() => { void load() }, [load])

  // Someone else changed this page (an agent, another tab): reload quietly when nothing is pending here,
  // otherwise flag it; the next save then goes through the usual conflict flow.
  const [remote, setRemote] = useState<string | null>(null)
  useEffect(() => onLive(m => {
    // Already what we have: every field's hash matches our base (our own save, a no-op, or a body-only save
    // from the room, which the editor already shows live).
    const ours = m.type === 'page' && m.pageId === pageId && !!m.shas && fieldShas(m.shas).every(([role, sha]) => base.current[role as SlotRole] === sha)
    // `tree`: the page was moved, restored or deleted.
    const relevant = ((m.type === 'page' || m.type === 'tree') && m.pageId === pageId) || m.type === 'reconnect'
    if (!relevant || ours) return
    // Our own save can announce itself before its response arrives: decide once the response is in.
    if (inFlight.current && m.type === 'page') { heldRemote.current = m; return }
    remoteRef.current = m.type === 'page' ? (m.source ?? 'web') : remoteRef.current
    if (!dirty.current.size) { remoteRef.current = null; void load(); setRemote(null) }
    else if (m.type === 'page') setRemote(m.source ?? 'web')
    // Edits the server refused or missed go now; it answers with a conflict when the page changed under them.
    else if (m.type === 'reconnect') void save()
  }), [pageId, load, save])

  // Leaving the page (another page, or the tab closing) seals the revision, so the next visit's edits
  // become a revision of their own and stay separately revertible. keepalive lets the request outlive the
  // tab; bodies over its 64 KB cap go as a normal request, and IndexedDB still holds them if that fails.
  const edited = useRef(false)
  const knownRev = useRef<string | null>(null)
  const heldRemote = useRef<{ shas?: Record<string, string>, source?: string } | null>(null)
  const remoteRef = useRef<string | null>(null)
  const leave = useCallback(() => {
    if (!edited.current) return
    edited.current = false
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const headers = { 'content-type': 'application/json' }
    if (dirty.current.size) {
      const slots: SlotsPayload = {}
      const sentBase: SlotShas = {}
      for (const role of dirty.current) { (slots as Record<string, unknown>)[role] = draftRef.current[role]; sentBase[role] = base.current[role] }
      const body = JSON.stringify({ base: sentBase, slots, seal: true })
      void fetch(`/api/pages/${pageId}`, { method: 'PUT', headers, body, keepalive: body.length < 60_000 })
        .then(r => { if (r.ok) { dirty.current.clear(); void idbDeleteOwn(pageId) } }).catch(() => {})
    } else {
      void fetch(`/api/pages/${pageId}/seal`, { method: 'POST', headers, body: '{}', keepalive: true }).catch(() => {})
    }
  }, [pageId])

  useEffect(() => {
    const online = () => { if (validating.current) void load(); else if (dirty.current.size) void save() }
    const offline = () => { if (dirty.current.size) setStatus('offline') }
    const beforeUnload = (e: BeforeUnloadEvent) => { if (dirty.current.size) e.preventDefault() }
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [save, leave, load])

  const update = useCallback(<R extends SlotRole>(role: R, value: SlotsPayload[R]) => {
    if (refuseEdit()) return
    draftRef.current = { ...draftRef.current, [role]: value }
    setDraft(draftRef.current)
    dirty.current.add(role)
    edited.current = true
    version.current++
    setStatus(s => s === 'conflict' ? s : navigator.onLine ? 'dirty' : 'offline')
    void persistPending()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), DEBOUNCE_MS)
  }, [persistPending, save])

  const resolveConflict = useCallback(async (keep: 'mine' | 'theirs') => {
    if (!conflict) return
    if (keep === 'theirs') {
      await idbDeleteOwn(pageId)
      await load()
      return
    }
    // Keep mine: rebase onto the server's current content and send again.
    base.current = { ...conflict.server.shas }
    setData(conflict.server)
    const next = { ...conflict.server.slots, ...draftRef.current, ...conflict.mine }
    draftRef.current = next
    setDraft(next)
    for (const r of Object.keys(conflict.mine) as SlotRole[]) dirty.current.add(r)
    setConflict(null)
    version.current++
    await save()
  }, [conflict, load, pageId, save])

  return { data, draft, status, error, conflict, notFound, update, save, reload: load, resolveConflict, remote,
    /** Drop unsaved local edits (memory and IndexedDB) and load the server's version. */
    discardAndReload: async () => { dirty.current.clear(); await idbDeleteOwn(pageId); setRemote(null); await load() } }
}
