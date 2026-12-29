import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, refusedReadOnly, type PageData, type SaveResult, type SlotShas } from './api'
import { SYS, encodeSlot, type SlotRole, type SlotsPayload } from '@/shared/model'
import { findNewPage, isUntouched, localPage, newPage, onNewPage, openLock, opened, opensLocally, sendNewPages, tellFields } from './newPages'
import { firstSlots, isUnsent } from './newPageRules'
import { onLive } from './live'
import { LocalDb, answer } from './localDb'
import { readOnlyNow, refuseEdit } from './readOnly'
import { boot } from './boot'
import { cachedPage, fetchPage, storeSaved } from './pageCache'

// Autosave of a page's fields (props, and a collection's schema and views) with a local safety net: unsent
// edits sit in IndexedDB until the server accepts them, so a dropped connection or a closed tab loses nothing.
// Every save names the content it was based on; the server answers 409 when that is stale, and the user picks
// a side — never a silent overwrite. The body is not here: it is edited live in the page's room (room.ts).
// A page read earlier this session opens from the cache (pageCache.ts) at once. Unless that copy is fresh it is
// revalidated, and edits made meanwhile wait: they are then reconciled exactly like a recovered draft.
// A page the server does not have yet (newPages.ts) opens from its record. Its draft is all there is of its fields, so
// every tab shows it, whoever wrote it, and it has no base until the page is created.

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
/** This tab's draft of a page, or a dead tab's; never a draft another open tab is still writing. Fails when it cannot be read, which is not the same as none. */
async function adoptable(pageId: string) {
  const p = await idbGet(pageId)
  return p && !(await ownerAlive(p.owner)) ? p : undefined
}
/** Whether this browser, in any tab, holds changes to the page's fields the server has not accepted. */
export const hasUnsavedFields = async (pageId: string) => !!await idbGet(pageId)
/** Drop the page's draft unless another open tab owns it. */
async function dropOwn(pageId: string) {
  if (await adoptable(pageId)) await idbDelete(pageId)
}
const idbDeleteOwn = (pageId: string) => dropOwn(pageId).catch(() => {})
/** Roles other than the body, which the room owns. */
const fieldShas = (shas: Record<string, string> | undefined) => Object.entries(shas ?? {}).filter(([role]) => role !== 'main')

// The product's former name; renaming the database would lose drafts saved before an upgrade.
const db = new LocalDb('sili', 'pending', { keyPath: 'pageId' })
const idbGet = (pageId: string) => db.run('readonly', s => answer<Pending | undefined>(s.get(pageId)))
const idbPut = (p: Pending) => db.run('readwrite', async s => { await answer(s.put(p)) })
const idbDelete = (pageId: string) => db.run('readwrite', async s => { await answer(s.delete(pageId)) })

// ---- drafts of pages the server does not have yet, or that nobody has open ----

export const readDraft = (pageId: string) => idbGet(pageId).catch(() => undefined)
export const dropDraft = (pageId: string) => idbDelete(pageId).catch(() => {})
/** The page was created with these hashes: what was written before is based on them. */
export async function rebaseDraft(pageId: string, shas: SlotShas) {
  const p = await readDraft(pageId)
  if (p) await idbPut({ ...p, base: Object.fromEntries(Object.keys(p.slots).map(r => [r, p.base[r as SlotRole] ?? shas[r as SlotRole]])) })
}
/** Saves the draft of a page nobody has open. What the server refuses stays, and shows when the page is opened. False: try again. */
export async function sendDraft(pageId: string): Promise<boolean> {
  const p = await readDraft(pageId)
  if (!p) return true
  try { await api(`/api/pages/${pageId}`, { method: 'PUT', body: { base: p.base, slots: p.slots }, quiet: true, timeout: 20_000 }) } catch (e) {
    if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500 || e.status === 401 || e.status === 429) return false
    // Saved already by an attempt whose answer was lost.
    const theirs = e.status === 409 && e.body?.slots as SlotsPayload | undefined
    if (!theirs || !(Object.entries(p.slots) as [SlotRole, unknown][]).every(([r, v]) => theirs[r] !== undefined && encodeSlot(r, theirs[r]) === encodeSlot(r, v))) return true
  }
  if ((await readDraft(pageId))?.at === p.at) await idbDelete(pageId)
  return true
}
/** Changes the fields of a page the server does not have, from outside its editor (a table cell, another page's property panel). */
export async function editUnsent(pageId: string, change: (slots: SlotsPayload) => SlotsPayload) {
  const r = newPage(pageId)
  if (!r || refuseEdit()) return
  const p = await readDraft(pageId), next = change({ ...firstSlots(r), ...p?.slots })
  await idbPut({ pageId, base: p?.base ?? {}, slots: { ...p?.slots, ...next }, at: Date.now(), owner: TAB_ID })
  tellFields(pageId)
}

export type SaveStatus = 'loading' | 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict' | 'error'

export interface Conflict { server: PageData, mine: SlotsPayload }

const DEBOUNCE_MS = 1200
/** A draft the browser's database did not take is written again after this long. */
const STORE_AGAIN_MS = 5_000
const HELD = '网站暂时只读，刚才的改动还没有保存。它们留在这台设备上，恢复编辑后会自动保存。'

export function usePageDraft(pageId: string) {
  // The first render already shows a cached copy, so a page opened again never flashes the skeleton.
  // Neither does one just made here. One that was written in before waits for its draft.
  const [data, setData] = useState<PageData | null>(() => {
    const r = newPage(pageId)
    return isUnsent(r) && opensLocally(r) && isUntouched(pageId) ? localPage(r) : cachedPage(pageId)?.data ?? null
  })
  const [draft, setDraft] = useState<SlotsPayload>(() => ({ ...data?.slots }))
  const [status, setStatus] = useState<SaveStatus>('loading')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [notFound, setNotFound] = useState(false)
  /** Unsaved edits, or that there are none any more, could not be written on this device. */
  const [unstored, setUnstored] = useState(false)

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

  /** The draft of the last visit could not be read when the page opened: it must not be written over, nor dropped, unseen. */
  const unread = useRef(false), loadNow = useRef<() => void>(() => {})
  const storeAgain = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), left = useRef(false)
  const storePending = useCallback(async () => {
    if (unread.current) {
      const older = await adoptable(pageId)
      // What is typed now goes to the server first. The older draft is weighed against that, and may conflict.
      if (older && dirty.current.size) throw new Error('an older draft is in its place')
      unread.current = false
      if (older) { if (!left.current) loadNow.current(); return }
    }
    if (!dirty.current.size) return dropOwn(pageId)
    // Another tab may have written other fields of it.
    const others = isUnsent(newPage(pageId)) ? await idbGet(pageId) : undefined
    if (!dirty.current.size) return
    const slots: SlotsPayload = {}
    const pbase: SlotShas = {}
    for (const role of dirty.current) {
      (slots as Record<string, unknown>)[role] = draftRef.current[role]
      pbase[role] = base.current[role] ?? others?.base[role]
    }
    await idbPut({ pageId, base: { ...others?.base, ...pbase }, slots: { ...others?.slots, ...slots }, at: Date.now(), owner: TAB_ID })
    if (isUnsent(newPage(pageId))) tellFields(pageId, dirty)
  }, [pageId])
  const storing = useRef(false), more = useRef(false)
  /** Never fails: saving to the server goes on without this device's database. One at a time, and then only the latest: a database that does not answer would keep each keystroke waiting. */
  const persistPending = useCallback(async () => {
    if (storing.current) { more.current = true; return }
    storing.current = true
    clearTimeout(storeAgain.current)
    try {
      do { more.current = false; await storePending() } while (more.current)
      setUnstored(false)
    } catch {
      setUnstored(true)
      clearTimeout(storeAgain.current)
      // Opened again, the page may have a newer draft than this one.
      if (!left.current) storeAgain.current = setTimeout(() => void persistPending(), STORE_AGAIN_MS)
    } finally { storing.current = false }
  }, [storePending])
  useEffect(() => { left.current = false; return () => { left.current = true; clearTimeout(storeAgain.current) } }, [])

  const save = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (inFlight.current || validating.current || !dirty.current.size || isUnsent(newPage(pageId))) return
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
      void persistPending()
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

  /** Shows a page only this browser has, with its draft. What was typed here meanwhile stays. */
  const loadUnsent = useCallback(async () => {
    const stored = await readDraft(pageId), mine = !!stored && !(await ownerAlive(stored.owner)), r = newPage(pageId)
    if (!isUnsent(r)) return
    opened(pageId)
    const local = localPage(r)
    // The collection it is a member of may be unsent too, and have changed since.
    const above = r.collection && isUnsent(newPage(r.collection.id)) ? (await readDraft(r.collection.id))?.slots.schema : undefined
    if (above) local.collection = { ...r.collection!, schema: above }
    // Nothing is awaited from here until it shows: what is typed meanwhile would be lost.
    const typed: SlotsPayload = Object.fromEntries([...dirty.current].map(role => [role, draftRef.current[role]]))
    draftRef.current = { ...local.slots, ...stored?.slots, ...typed }
    if (mine) for (const role of Object.keys(stored.slots) as SlotRole[]) dirty.current.add(role)
    base.current = {}
    setDraft(draftRef.current)
    setData(local)
    setStatus(dirty.current.size ? 'dirty' : 'saved')
    // The draft is this tab's to send from now on.
    if (mine && stored.owner !== TAB_ID) await persistPending()
  }, [pageId, persistPending])

  /** `created`: the page shown so far only from this browser is on the server now. `again`: after looking for its record. */
  const load = useCallback(async (how?: 'created' | 'again') => {
    setNotFound(false)
    const made = newPage(pageId)
    if (isUnsent(made)) {
      if (opensLocally(made)) await loadUnsent()
      return
    }
    const created = how === 'created'
    // Set first: a save meanwhile would make what is read next look like someone else's change.
    if (created) validating.current = true
    // What was written before may be on its way without this editor; it is read again after that.
    if (made) await openNow.current
    if (!created) setStatus('loading')
    setConflict(null)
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
      validating.current = !!cached || created
      try {
        server = await fetchPage(pageId)
      } catch (err) {
        if (created && !(err instanceof ApiError && err.status === 404)) {
          // Not needed to go on: the hashes it was created with tell whether someone else changed it.
          validating.current = false
          setStatus(dirty.current.size ? 'dirty' : 'saved')
          if (dirty.current.size) void save()
          return
        }
        // After a reload it is shown from its record, which is read only once it is known who is signed in.
        if (how !== 'again' && !cached) {
          await boot().catch(() => {})
          if (await findNewPage(pageId)) return load('again')
        }
        if (err instanceof ApiError && err.status === 404) { validating.current = false; setNotFound(true) }
        // A cached copy stays on screen; its edits wait for the next load (coming online retries).
        setStatus(cached && !(err instanceof ApiError) ? 'offline' : 'error')
        return
      }
      validating.current = false
    }
    // Edits typed on the cached copy are a draft based on it, reconciled like one recovered from IndexedDB.
    // Nothing is awaited from here until it shows: what is typed meanwhile would be lost.
    const stored = await adoptable(pageId).then(p => { unread.current = false; return p }, () => { unread.current = true; return undefined })
    if (unread.current) void persistPending()
    const typed: Pending | undefined = dirty.current.size ? { pageId, base: {}, slots: {}, at: Date.now() } : undefined
    for (const role of dirty.current) { (typed!.slots as Record<string, unknown>)[role] = draftRef.current[role]; typed!.base[role] = base.current[role] }
    base.current = { ...server.shas }
    dirty.current = new Set()
    let next: SlotsPayload = { ...server.slots }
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
  }, [pageId, save, loadUnsent, persistPending])
  loadNow.current = () => void load()

  // Every tab with the page open holds this lock. Without it, what was written before the page was created is sent
  // for it (newPages.ts).
  const openNow = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    let close = () => {}
    const closed = new Promise<void>(resolve => { close = resolve })
    openNow.current = new Promise(resolve => {
      if (navigator.locks) void navigator.locks.request(openLock(pageId), { mode: 'shared' }, () => { resolve(); return closed })
      else resolve()
    })
    void load()
    return () => {
      close()
      const r = newPage(pageId)
      if (!r) return
      // Whoever opens or sends it next may have the draft, though this tab lives on.
      void readDraft(pageId).then(async p => { if (p?.owner === TAB_ID) await idbPut({ ...p, owner: undefined }) }).catch(() => {}).then(sendNewPages)
    }
  }, [load, pageId])

  useEffect(() => onNewPage(e => {
    if (e.id !== pageId) return
    if (e.type === 'fields') {
      if (e.from === dirty) return
      void readDraft(pageId).then(p => {
        if (!p || !isUnsent(newPage(pageId))) return
        const theirs = p.owner !== TAB_ID
        // They are the other editor's to send; what it did not write is still shown as it is here.
        if (theirs) dirty.current.clear()
        else for (const role of Object.keys(p.slots) as SlotRole[]) dirty.current.add(role)
        draftRef.current = { ...draftRef.current, ...p.slots }
        setDraft(draftRef.current)
      })
      return
    }
    if (e.type === 'created') { base.current = { ...e.shas }; void load('created'); return }
    void load()
  }), [pageId, load])

  // Someone else changed this page (an agent, another tab): reload quietly when nothing is pending here,
  // otherwise flag it; the next save then goes through the usual conflict flow.
  const [remote, setRemote] = useState<string | null>(null)
  useEffect(() => onLive(m => {
    // Its creation is announced before the answer to it arrives, which says all there is to know.
    if (isUnsent(newPage(pageId))) return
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
    if (!edited.current || isUnsent(newPage(pageId))) return
    edited.current = false
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const headers = { 'content-type': 'application/json' }
    if (dirty.current.size) {
      const slots: SlotsPayload = {}
      const sentBase: SlotShas = {}
      for (const role of dirty.current) { (slots as Record<string, unknown>)[role] = draftRef.current[role]; sentBase[role] = base.current[role] }
      const body = JSON.stringify({ base: sentBase, slots, seal: true })
      void fetch(`/api/pages/${pageId}`, { method: 'PUT', headers, body, keepalive: body.length < 60_000 })
        .then(r => { if (r.ok) { dirty.current.clear(); if (!unread.current) void idbDeleteOwn(pageId) } }).catch(() => {})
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

  return { data, draft, status, error, unstored, conflict, notFound, update, save, reload: load, resolveConflict, remote,
    /** Drop unsaved local edits (memory and IndexedDB) and load the server's version. */
    discardAndReload: async () => { dirty.current.clear(); await idbDeleteOwn(pageId); setRemote(null); await load() } }
}
