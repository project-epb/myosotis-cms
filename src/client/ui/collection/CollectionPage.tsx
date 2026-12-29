import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Plus, Settings2 } from 'lucide-react'
import { api, movePage, newId, patchProps, type ViewData, type ViewRow } from '../../api'
import { neighbours, reorder } from '../dnd'
import { createPageOptimistic, useNewPages, useUnsent } from '../../newPages'
import { isUnsent } from '../../newPageRules'
import { useTreeVersion, useWorkspaces } from '../../store'
import { UnsentMembers } from '../NewPages'
import { readDraft } from '../../draft'
import { BOARD_ROWS, boardGroup } from '@/shared/board'
import { matchesFilters } from '@/shared/row-filter'
import { rowOrder } from '@/shared/row-order'
import { COVER_FROM_BODY, SYS, VIEW_NAME, type Props, type ViewDef } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { ConflictBanner, PublishRow, TitleInput, TopBar } from '../doc/PageChrome'
import { PageBody, useDraftRoom } from '../doc/BodyEditor'
import { PageCover, PageIconAndActions } from '../doc/PageMedia'
import { Button, Spinner, cx, useOnce } from '../primitives'
import { TableView } from './TableView'
import { GalleryView } from './GalleryView'
import { BoardView, type CardMove } from './BoardView'
import { NEAR, scrollRoot } from '../lazy'
import { PageStyles } from '../UserStyles'
import { BoardSkeleton, GallerySkeleton, RowsSkeleton, useLoading } from '../skeletons'
import { NewViewMenu, ViewTabs } from './ViewTabs'
import { ViewToolbar, type ToolbarPanel } from './ViewToolbar'
import type { CollectionHost } from '../props/PropertyMenu'
import { SchemaEditor } from './SchemaEditor'
import { onLive } from '../../live'
import { appendRows, applyChange, memberChange, rereadLater, type Doubt, type MemberChange, type RowList, type RowRules } from '../../liveRows'
import { meNow } from '../../me'
import { keepRows, rowsFromCopy } from '../../viewCache'
import type { Staleness } from './StaleNote'

/** Rows per request; the end of the list coming into view loads the next page. */
const PAGE = 100
/** A reread (after changes the live messages do not settle) refetches what is shown, up to this many rows. */
const MAX_REREAD = 500
/** A page is in the database before its message arrives: counts read less than this ago may have it in them already. */
const FRESH_MS = 10_000

const NOTHING = { total: 0, all: 0 }

export function CollectionPage({ draft }: { draft: Draft }) {
  const colId = draft.data!.page.id
  const schema = draft.draft.schema ?? { properties: [] }
  const views = draft.draft.views ?? []
  const [viewId, setViewId] = useState<string | null>(() => localStorage.getItem(`view:${colId}`))
  const view = views.find(v => v.id === viewId) ?? views[0]
  // The rows and counts are changed by reads, drags and live messages, several between two renders: `list` is what they
  // work on, the state only shows it.
  const list = useRef<RowList | null>(null)
  const [shownList, showList] = useState<RowList | null>(null)
  const setList = useCallback((next: RowList | null) => { list.current = next; showList(next) }, [])
  const setRows = useCallback((next: ViewRow[] | ((rows: ViewRow[]) => ViewRow[])) => {
    const l = list.current
    if (l) setList({ ...l, rows: typeof next === 'function' ? next(l.rows) : next })
  }, [setList])
  const rows = shownList?.rows ?? null, counts = shownList ?? NOTHING
  // Rows from this browser's copy, or not reread since: shown, but not a base for edits.
  const [stale, setStale] = useState<Staleness>(null)
  const locked = stale !== null
  const board = view?.type === 'board'
  const canEdit = (draft.data!.access ?? 0) >= 2
  const [loadingMore, setLoadingMore] = useState(false)
  const [schemaOpen, setSchemaOpen] = useState(false)
  const [panel, setPanel] = useState<ToolbarPanel>(null)
  const [showDesc, setShowDesc] = useState(() => !!(draft.data!.slots.main ?? '').trim())
  const navigate = useNavigate()
  // Opened only while the description shows: most collections have none, and a room is a Durable Object.
  const room = useDraftRoom(draft, showDesc)

  // The server filters, sorts and pages; the view's filters and sorts go along, unsaved edits included.
  const query = useMemo(() => JSON.stringify({ filters: view?.filters ?? [], sorts: view?.sorts ?? [] }), [view?.filters, view?.sorts])
  // A ref: views with the same filters and sorts share their rows, so switching between them reads nothing.
  const shownView = useRef(view?.id)
  shownView.current = view?.id
  /** Rows a read of the current view starts with. A ref: changing the view's type alone does not make its query another one. */
  const first = useRef(PAGE)
  first.current = board ? BOARD_ROWS : PAGE
  // Responses of an older query (or an older reread) are dropped.
  const generation = useRef(0)
  /** A read of the first rows is on its way; the query the rows shown answer. */
  const reading = useRef(false), answered = useRef('')
  /** When the counts were read, and the most rows that read could bring (0: none, or rows from this browser's copy). */
  const countedAt = useRef(0), readTo = useRef(0)
  /** See RowRules. */
  const loose = useRef(new Set<string>()), appended = useRef(new Set<string>())
  /** Changes that arrive while a read is on its way, one list per read: its answer may be from before them. */
  const flights = useRef(new Set<MemberChange[]>())
  /**
   * Card moves, written one after another: each names neighbours the one before may have placed. Reads wait for them
   * (`owed`), or an answer from before a write would put its card back for a moment. `moving` has the values the cards
   * were last dropped on, for as long as they are being written.
   */
  const writes = useRef({ queue: Promise.resolve(), pending: 0, owed: false, moving: new Map<string, { left: number, props: Props }>() })
  /**
   * Rows being put elsewhere in the manual order, until the server says where: how many moves are unanswered, the keys
   * they were given, and the last one a message told.
   */
  const placing = useRef(new Map<string, { left: number, keys: string[], told?: string }>())
  // The server knows nothing of an unsent collection: its members are those made here, unsent as well.
  const unsent = !!useUnsent(colId)
  const own = useNewPages().filter(r => r.parentId === colId && isUnsent(r))
  const ownNow = useRef(own)
  ownNow.current = own
  const fetchRows = useCallback(async (offset: number, limit: number, known?: { total: number, all: number }): Promise<Pick<ViewData, 'rows' | 'total' | 'all'>> => {
    if (!unsent) return api<ViewData>(`/api/collections/${colId}/query`, { body: { ...JSON.parse(query), offset, limit, known } })
    const all = await Promise.all(ownNow.current.map(async (r): Promise<ViewRow> => {
      const props = { ...r.properties, ...(await readDraft(r.id))?.slots.props }
      return { id: r.id, title: String(props[SYS.title] ?? r.title), slug: null, isPublic: false, createdAt: r.at, updatedAt: r.at, images: 0, props, sortKey: r.id }
    }))
    const { filters, sorts } = JSON.parse(query) as Pick<RowRules, 'filters' | 'sorts'>, schema = schemaNow.current
    const rows = all.filter(r => matchesFilters(r, filters, schema)).sort(rowOrder(schema, sorts))
    return { rows, total: rows.length, all: all.length }
  }, [colId, query, unsent])
  const schemaNow = useRef(schema)
  schemaNow.current = schema
  /** Takes a change into the list; what is left to doubt. */
  const take = useCallback((change: MemberChange): Doubt => {
    // Rows from this browser's copy, or of a query no longer shown: the read under way, or about to start, replaces them.
    if (!list.current || !readTo.current || answered.current !== query) return 'rows'
    const { filters, sorts } = JSON.parse(query) as Pick<RowRules, 'filters' | 'sorts'>
    const { list: next, doubt } = applyChange(list.current, change, {
      filters, sorts, schema: schemaNow.current, loose: loose.current, appended: appended.current,
      max: first.current === BOARD_ROWS ? BOARD_ROWS : undefined, fresh: Date.now() - countedAt.current < FRESH_MS,
    })
    if (next !== list.current) setList(next)
    return doubt
  }, [query, setList])
  const reload = useRef<() => Promise<void>>(async () => {})
  const later = useMemo(() => rereadLater(() => void reload.current().catch(() => {})), [])
  useEffect(() => later.clear, [later])
  /** The first rows again, as many as are shown now (at least a page), e.g. after changes the messages did not settle. */
  const loadRows = useCallback(async (limit = Math.min(MAX_REREAD, Math.max(first.current, list.current?.rows.length ?? 0))) => {
    if (writes.current.pending) { writes.current.owed = true; return }
    const gen = ++generation.current
    reading.current = true
    // It answers every doubt so far.
    later.clear()
    const missed: MemberChange[] = []
    flights.current.add(missed)
    const data = await fetchRows(0, limit)
      .catch(e => { if (gen === generation.current) { setStale(s => s && 'failed'); if (missed.length) later.changed('rows') } throw e })
      .finally(() => { flights.current.delete(missed); if (gen === generation.current) reading.current = false })
    if (gen !== generation.current) return
    answered.current = query
    readTo.current = limit
    countedAt.current = Date.now()
    loose.current = new Set(placing.current.keys())
    appended.current.clear()
    setList({ rows: data.rows, total: data.total, all: data.all })
    for (const change of missed) later.changed(take(change))
    setStale(null)
    if (shownView.current && !unsent) keepRows(colId, shownView.current, { query, rows: data.rows.slice(0, first.current), total: data.total, all: data.all })
  }, [fetchRows, colId, query, unsent, later, take, setList])
  reload.current = loadRows
  const firstQuery = useRef(true)
  useEffect(() => {
    // A changed filter or sort refetches after a pause, so typing a filter value does not query per keystroke.
    if (firstQuery.current) {
      firstQuery.current = false
      let done = false, failed = false
      loadRows(first.current).then(() => { done = true }, () => { failed = true })
      if (view) void rowsFromCopy(colId, view.id, query).then(copy => {
        if (!copy || done || list.current?.rows.length) return
        answered.current = query
        readTo.current = 0
        setList({ rows: copy.rows, total: copy.total, all: copy.all })
        setStale(failed ? 'failed' : 'checking')
      })
      return
    }
    const timer = setTimeout(() => void loadRows(first.current), 250)
    return () => clearTimeout(timer)
  }, [loadRows])
  // Coming from a table with the same filters and sorts, a board finds only the rows that table had read.
  // Not one whose cards were moved away or deleted since it was read: it keeps what is left until the reread.
  const ownVersion = JSON.stringify([own, useTreeVersion()])
  useEffect(() => { if (unsent && !firstQuery.current) void loadRows() }, [unsent && ownVersion])
  const partial = board && !!rows && rows.length < Math.min(counts.total, BOARD_ROWS) && readTo.current < BOARD_ROWS
  useEffect(() => { if (partial && !reading.current && answered.current === query) void loadRows(BOARD_ROWS) }, [partial, rows, loadRows])
  const loadMore = useCallback(async () => {
    if (board || loadingMore || locked || !rows || rows.length >= counts.total) return
    setLoadingMore(true)
    const gen = generation.current
    const missed: MemberChange[] = []
    flights.current.add(missed)
    try {
      // From the last row on, which has to come back: without it rows before it are gone and this page would skip some.
      // Loose rows may sort after it by now, which moves it up by as many.
      const anchor = rows.findLast(r => !loose.current.has(r.id))?.id
      const back = 1 + rows.filter(r => loose.current.has(r.id)).length
      const offset = Math.max(0, rows.length - back), limit = Math.min(MAX_REREAD, PAGE + back)
      const data = await fetchRows(offset, limit, { total: counts.total, all: counts.all })
      const now = list.current
      if (gen !== generation.current || !now) return
      const next = appendRows(now.rows, data.rows, anchor)
      if (!next) { await loadRows(); return }
      for (const r of next.slice(now.rows.length)) appended.current.add(r.id)
      if (data.rows.length < limit) {
        // The end: now it is known how many there are, but for what changed meanwhile.
        const all = now.all - now.total + next.length
        setList({ rows: next, total: next.length, all: JSON.parse(query).filters.length ? now.all : all })
        appended.current.clear()
        for (const change of missed) later.changed(take(change))
      } else {
        setList({ ...now, rows: next, total: Math.max(now.total, next.length) })
        // Counted already when they arrived; some belong among the rows only now that these are longer.
        for (const change of missed) {
          const { total, all } = list.current!, doubt = take(change)
          setList({ ...list.current!, total, all })
          later.changed(doubt === 'rows' ? doubt : null)
        }
      }
    } finally { flights.current.delete(missed); setLoadingMore(false) }
  }, [board, loadingMore, locked, rows, counts, query, fetchRows, loadRows, later, take, setList])
  // The end of the list coming into view loads the next page.
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) void loadMore() }, { root: scrollRoot(el), rootMargin: NEAR })
    io.observe(el)
    return () => io.disconnect()
  }, [loadMore])
  // Rows change when a member is edited, added, moved or removed anywhere (this tab, other tabs, agents). The messages
  // say what became of it, and the list follows without a read: D1 bills by rows read, and a reread reads the whole
  // collection. Only what they do not settle rereads, once the changes pause (liveRows.ts).
  const schemaSha = useRef(draft.data!.shas.schema)
  const workspaceId = draft.data!.page.workspaceId
  const role = useWorkspaces().find(w => w.id === workspaceId)?.role
  useEffect(() => onLive(m => {
    if (m.type === 'reconnect') { void loadRows().catch(() => {}); return }
    if (m.type === 'page' && m.pageId === colId) {
      // The collection itself: only its schema changes what members' rows hold, and how they sort.
      if (m.shas?.schema === schemaSha.current) return
      schemaSha.current = m.shas?.schema
      later.changed('rows')
      return
    }
    let change = memberChange(m, colId, { id: meNow()?.id, role })
    if (!change) return
    const w = writes.current
    if (change.kind === 'saved') {
      const row = change.row, dropped = w.moving.get(row.id)?.props ?? {}
      // Moved again before this answer to an earlier move: the card stays where it is, and a reread tells what came last.
      if (Object.entries(dropped).some(([k, v]) => (row.props[k] ?? null) !== v)) w.owed = true
      change = { ...change, row: { ...row, props: { ...row.props, ...dropped } } }
    } else if (change.kind === 'placed') {
      // Our own move, most likely: its answer says where the row goes, and an earlier one must not take it back.
      const p = placing.current.get(change.id)
      if (p) { p.told = change.sortKey; return }
    }
    for (const missed of flights.current) missed.push(change)
    const doubt = take(change)
    // A read of the first rows is on its way: its answer is judged with this change in mind.
    later.changed(reading.current ? null : doubt)
  }), [colId, role, loadRows, later, take])
  /** A row was dropped somewhere: it stays there until each of its moves is answered (`release`). */
  const hold = (id: string) => {
    const p = placing.current.get(id) ?? { left: 0, keys: [] }
    p.left++
    placing.current.set(id, p)
    loose.current.add(id)
  }
  /** One move is through, to `sortKey`, or failed. After the last, the row goes where the server has it. */
  const release = (id: string, sortKey?: string) => {
    const p = placing.current.get(id)!
    if (sortKey !== undefined) p.keys.push(sortKey)
    if (--p.left) return
    placing.current.delete(id)
    const last = p.keys.at(-1)
    if (last === undefined) return
    // Out of place no longer because of the drag; nor is it taken for a row edited in place.
    loose.current.delete(id)
    const change: MemberChange = { kind: 'placed', id, sortKey: last }
    for (const missed of flights.current) missed.push(change)
    later.changed(take(change))
    // Someone else moved it meanwhile: before our move or after it.
    if (p.told !== undefined && !p.keys.includes(p.told)) later.changed('rows')
  }
  useEffect(() => { if (view) localStorage.setItem(`view:${colId}`, view.id) }, [colId, view])

  const shown = partial ? null : rows
  const rowLoad = useLoading(!shown)

  const updateView = (next: ViewDef) => draft.update('views', views.map(v => v.id === next.id ? next : v))
  // Property menus edit the schema and views through the page's draft (autosaved like any other field).
  const host: CollectionHost = {
    id: colId,
    schema,
    canEditSchema: (draft.data?.access ?? 0) >= 3,
    update: fn => {
      const next = fn({ schema, views })
      if (next.schema) draft.update('schema', next.schema)
      if (next.views) draft.update('views', next.views)
    },
    flush: () => draft.save(),
    reload: () => draft.reload(),
  }
  const addView = (type: ViewDef['type']) => {
    const v: ViewDef = { id: newId('v_'), name: VIEW_NAME[type], type, filters: [], sorts: [], columns: schema.properties.slice(0, 6).map(p => p.id),
      ...(type === 'gallery' ? { cover: schema.properties.find(p => p.type === 'files')?.id ?? COVER_FROM_BODY } : {}) }
    if (type === 'board') {
      v.group = schema.properties.find(p => p.type === 'select')?.id
      // The columns show the grouping value already; more than a few lines make a card a form.
      v.columns = schema.properties.filter(p => p.id !== v.group && p.type !== 'files').slice(0, 3).map(p => p.id)
    }
    draft.update('views', [...views, v])
    setViewId(v.id)
  }
  const removeView = (id: string) => {
    if (views.length <= 1) return
    draft.update('views', views.filter(v => v.id !== id))
    setViewId(null)
  }
  const reorderViews = (next: ViewDef[]) => {
    // Whoever has picked none sees the first, which may now be another.
    if (view) setViewId(view.id)
    draft.update('views', next)
  }
  // Manual order only exists while the view has no sorts; filtered-out rows keep their keys.
  const moveRow = async (id: string, target: string, side: 'before' | 'after') => {
    if (!rows) return
    const to = { parentId: colId, ...neighbours(rows.map(r => r.id), id, target, side) }
    setRows(reorder(rows, id, target, side))
    hold(id)
    try { release(id, (await movePage(id, to)).sortKey) } catch { release(id); void loadRows() }
  }
  const group = view && board ? boardGroup(view, schema) : undefined
  const moveCard = (id: string, { value, place }: CardMove) => {
    const row = rows?.find(r => r.id === id)
    if (!rows || !row || !group) return
    const to = place && { parentId: colId, ...neighbours(rows.map(r => r.id), id, place.target, place.side) }
    const wasBefore = rows[rows.indexOf(row) + 1]?.id
    let props: Props = value === undefined ? row.props : { ...row.props, [group.id]: value }
    const show = (rs: ViewRow[]) => rs.map(r => r.id === id ? { ...r, props } : r)
    setRows(place ? reorder(show(rows), id, place.target, place.side) : show(rows))
    const w = writes.current
    w.pending++
    // With sorts it stays where it was dropped, whatever it now sorts by.
    if (value !== undefined && view?.sorts.length) loose.current.add(id)
    const mine = w.moving.get(id) ?? { left: 0, props: {} }
    w.moving.set(id, { left: mine.left + 1, props: { ...mine.props, ...(value === undefined ? {} : { [group.id]: value }) } })
    if (reading.current) { generation.current++; reading.current = false; w.owed = true }
    if (place) hold(id)
    w.queue = w.queue.then(async () => {
      let key: string | undefined
      try {
        if (value !== undefined) {
          const seen = row.props[group.id] ?? null
          const now = await patchProps(id, { [group.id]: value }, { [group.id]: seen }).catch(e => { props = row.props; throw e })
          if (now) { props = now; throw new Error('changed elsewhere') }
        }
        // The rows end here but the collection goes on: without the next one the card would go after all of them.
        if (to && !to.nextId && counts.total > rows.length) to.nextId = (await fetchRows(rows.length, 1)).rows[0]?.id ?? null
        if (to) key = (await movePage(id, to)).sortKey
      } catch {
        setRows(rs => {
          if (!place) return show(rs)
          const back = show(rs), item = back.find(r => r.id === id)
          return !item ? back : wasBefore ? reorder(back, id, wasBefore, 'before') : [...back.filter(r => r !== item), item]
        })
        w.owed = true
      }
      if (place) release(id, key)
      const now = w.moving.get(id)!
      if (!--now.left) w.moving.delete(id)
      if (!--w.pending && w.owed) { w.owed = false; void reload.current().catch(() => {}) }
    })
  }
  /** `value`: the option of the board column it was added in. */
  const [addRow, adding] = useOnce(async (value: string | null = null) => {
    navigate(`/p/${createPageOptimistic(colId, 'page', '', undefined, group && value ? { [group.id]: value } : undefined, { id: colId, title: String(draft.draft.props?.[SYS.title] ?? ''), schema })}`)
  })

  return (
    <div className="min-h-full" data-myo-tree={colId}>
      <PageStyles draft={draft} />
      <TopBar draft={draft} rows={stale} room={room} />
      <ConflictBanner draft={draft} />
      <PageCover draft={draft} />
      <div className="max-w-[min(100%,90rem)] mx-auto px-5 sm:px-10 pt-6 sm:pt-12 pb-32">
        <div className="max-w-3xl">
          <PageIconAndActions draft={draft} />
          <TitleInput draft={draft} placeholder="未命名集合" />
          <div className="mt-2 mb-4 flex items-center gap-3">
            <PublishRow draft={draft} />
            {!showDesc && <button onClick={() => setShowDesc(true)} className="text-[13px] text-muted hover:text-ink">+ 描述</button>}
          </div>
          {showDesc && <div className="mb-8"><PageBody draft={draft} room={room} emptyHint="集合描述…" /></div>}
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-line mb-1">
          <ViewTabs views={views} current={view?.id} editable={canEdit && !locked} onPick={setViewId} onRename={updateView} onRemove={removeView} onReorder={reorderViews} />
          {canEdit && !locked && <NewViewMenu onAdd={addView} />}
          <div className="ml-auto flex flex-wrap items-center gap-1 max-sm:w-full max-sm:justify-end max-sm:py-1">
            {view && <ViewToolbar view={view} schema={schema} onChange={updateView} panel={panel} onPanel={setPanel} />}
            <Button size="sm" onClick={() => setSchemaOpen(true)}><Settings2 size={14} /> 属性</Button>
            {canEdit && <Button size="sm" variant="solid" disabled={adding} onClick={() => void addRow()}>{adding ? <Spinner /> : <Plus size={14} />} 新建</Button>}
          </div>
        </div>

        {!unsent && <UnsentMembers pages={own} />}
        {rowLoad.skeleton && (board ? <BoardSkeleton /> : view?.type === 'gallery' ? <GallerySkeleton /> : <div className="pt-3"><RowsSkeleton /></div>)}
        <div className={rowLoad.reveal}>
        {shown && view?.type === 'table' && <TableView rows={shown} schema={schema} view={view} collectionId={colId} onViewChange={updateView} onMove={view.sorts.length || unsent ? undefined : moveRow} locked={locked} host={host} openFilters={() => setPanel('filter')} />}
        {shown && view?.type === 'gallery' && <GalleryView rows={shown} schema={schema} view={view} onMove={view.sorts.length || locked || unsent ? undefined : moveRow} />}
        {shown && view && board && <BoardView rows={shown} schema={schema} view={view} className="max-sm:-mx-5 max-sm:px-5"
          onMove={canEdit && !locked ? moveCard : undefined} manual={!view.sorts.length && !unsent && draft.data!.access >= 3}
          onAdd={canEdit ? value => void addRow(value) : undefined} onPickGroup={canEdit ? group => updateView({ ...view, group }) : undefined} />}
        {shown && <div ref={sentinel} className="mt-2 flex items-center gap-2 text-xs text-muted">
          {counts.total} 项{counts.all !== counts.total ? ` · 共 ${counts.all} 项` : ''}
          {board && counts.total > BOARD_ROWS && <span>看板只显示前 {BOARD_ROWS} 项</span>}
          {!board && shown.length < counts.total && (loadingMore ? <Spinner /> : <button onClick={() => void loadMore()} className="hover:text-ink">已显示 {shown.length} 项，加载更多</button>)}
        </div>}
        </div>
      </div>
      <SchemaEditor open={schemaOpen} onClose={() => setSchemaOpen(false)} host={host} view={view} onViewChange={updateView} />
    </div>
  )
}
