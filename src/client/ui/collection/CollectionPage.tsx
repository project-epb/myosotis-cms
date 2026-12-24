import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Plus, Settings2, Table2, LayoutGrid, X } from 'lucide-react'
import { api, movePage, newId, type ViewData, type ViewRow } from '../../api'
import { neighbours, reorder } from '../dnd'
import { refreshTree, createPageOptimistic } from '../../store'
import { COVER_FROM_BODY, type ViewDef } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { ConflictBanner, PublishRow, TitleInput, TopBar } from '../doc/PageChrome'
import { PageBody, useDraftRoom } from '../doc/BodyEditor'
import { PageCover, PageIconAndActions } from '../doc/PageMedia'
import { Button, Spinner, cx, useOnce } from '../primitives'
import { TableView } from './TableView'
import { GalleryView } from './GalleryView'
import { NEAR, scrollRoot } from '../lazy'
import { PageStyles } from '../UserStyles'
import { GallerySkeleton, RowsSkeleton, useLoading } from '../skeletons'
import { ViewToolbar, type ToolbarPanel } from './ViewToolbar'
import type { CollectionHost } from '../props/PropertyMenu'
import { SchemaEditor } from './SchemaEditor'
import { onLive } from '../../live'
import { keepRows, rowsFromCopy } from '../../viewCache'
import { StaleNote, type Staleness } from './StaleNote'

/** Rows per request; the end of the list coming into view loads the next page. */
const PAGE = 100
/** A reread (a change a pushed row cannot carry) refetches what is shown, up to this many rows. */
const MAX_REREAD = 500

export function CollectionPage({ draft }: { draft: Draft }) {
  const colId = draft.data!.page.id
  const schema = draft.draft.schema ?? { properties: [] }
  const views = draft.draft.views ?? []
  const [viewId, setViewId] = useState<string | null>(() => localStorage.getItem(`view:${colId}`))
  const view = views.find(v => v.id === viewId) ?? views[0]
  const [rows, setRows] = useState<ViewRow[] | null>(null)
  // Rows from this browser's copy, or not reread since: shown, but not a base for edits.
  const [stale, setStale] = useState<Staleness>(null)
  const locked = stale !== null
  const [counts, setCounts] = useState({ total: 0, all: 0 })
  const [loadingMore, setLoadingMore] = useState(false)
  const [schemaOpen, setSchemaOpen] = useState(false)
  const [panel, setPanel] = useState<ToolbarPanel>(null)
  const [showDesc, setShowDesc] = useState(() => !!(draft.data!.slots.main ?? '').trim())
  const navigate = useNavigate()
  // Opened only while the description shows: most collections have none, and a room is a Durable Object.
  const room = useDraftRoom(draft, showDesc)

  // The server filters, sorts and pages; the view's filters and sorts go along, unsaved edits included.
  const query = useMemo(() => JSON.stringify({ filters: view?.filters ?? [], sorts: view?.sorts ?? [] }), [view?.filters, view?.sorts])
  const loaded = useRef(0)
  loaded.current = rows?.length ?? 0
  // A ref: views with the same filters and sorts share their rows, so switching between them reads nothing.
  const shownView = useRef(view?.id)
  shownView.current = view?.id
  // Responses of an older query (or an older reread) are dropped.
  const generation = useRef(0)
  const fetchRows = useCallback((offset: number, limit: number) =>
    api<ViewData>(`/api/collections/${colId}/query`, { body: { ...JSON.parse(query), offset, limit } }), [colId, query])
  /** The first rows again, as many as are shown now (at least a page), e.g. after a change a row cannot carry. */
  const loadRows = useCallback(async (limit = Math.min(MAX_REREAD, Math.max(PAGE, loaded.current))) => {
    const gen = ++generation.current
    const data = await fetchRows(0, limit).catch(e => { if (gen === generation.current) setStale(s => s && 'failed'); throw e })
    if (gen !== generation.current) return
    setRows(data.rows)
    setCounts({ total: data.total, all: data.all })
    setStale(null)
    if (shownView.current) keepRows(colId, shownView.current, { query, rows: data.rows.slice(0, PAGE), total: data.total, all: data.all })
  }, [fetchRows, colId, query])
  const firstQuery = useRef(true)
  useEffect(() => {
    // A changed filter or sort refetches after a pause, so typing a filter value does not query per keystroke.
    if (firstQuery.current) {
      firstQuery.current = false
      let answered = false, failed = false
      loadRows(PAGE).then(() => { answered = true }, () => { failed = true })
      if (view) void rowsFromCopy(colId, view.id, query).then(copy => {
        if (!copy || answered || loaded.current) return
        setRows(copy.rows)
        setCounts({ total: copy.total, all: copy.all })
        setStale(failed ? 'failed' : 'checking')
      })
      return
    }
    const timer = setTimeout(() => void loadRows(PAGE), 250)
    return () => clearTimeout(timer)
  }, [loadRows])
  const loadMore = useCallback(async () => {
    if (loadingMore || locked || !rows || rows.length >= counts.total) return
    setLoadingMore(true)
    const gen = generation.current
    try {
      const data = await fetchRows(rows.length, PAGE)
      if (gen !== generation.current) return
      setRows(rs => { const have = new Set(rs?.map(r => r.id)); return [...(rs ?? []), ...data.rows.filter(r => !have.has(r.id))] })
      setCounts({ total: data.total, all: data.all })
    } finally { setLoadingMore(false) }
  }, [loadingMore, locked, rows, counts.total, fetchRows])
  // The end of the list coming into view loads the next page.
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) void loadMore() }, { root: scrollRoot(el), rootMargin: NEAR })
    io.observe(el)
    return () => io.disconnect()
  }, [loadMore])
  // Rows change when a member is edited, added, moved or removed anywhere (this tab, other tabs, agents). A saved
  // member arrives as its row and is patched in place; D1 bills the full reread by rows read, so only what a row
  // cannot carry (create, move, trash, a schema change, a reconnect) rereads the table.
  const schemaSha = useRef(draft.data!.shas.schema)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const reread = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void loadRows(), 300) }
    return onLive(m => {
      if (m.type === 'page' && m.parentId === colId && m.row) {
        const row = m.row
        setRows(rs => {
          if (rs && rs.some(r => r.id === row.id)) return rs.map(r => r.id === row.id ? row : r)
          reread()
          return rs
        })
        return
      }
      if (m.type === 'page' && m.pageId === colId) {
        // The collection itself: only its schema changes what members' rows hold.
        if (m.shas?.schema === schemaSha.current) return
        schemaSha.current = m.shas?.schema
      } else if (m.type !== 'reconnect' && m.type !== 'tree' && m.parentId !== colId) return
      reread()
    })
  }, [colId, loadRows])
  useEffect(() => { if (view) localStorage.setItem(`view:${colId}`, view.id) }, [colId, view])

  const shown = rows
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
    const v: ViewDef = { id: newId('v_'), name: type === 'table' ? '表格' : '画廊', type, filters: [], sorts: [], columns: schema.properties.slice(0, 6).map(p => p.id),
      ...(type === 'gallery' ? { cover: schema.properties.find(p => p.type === 'files')?.id ?? COVER_FROM_BODY } : {}) }
    draft.update('views', [...views, v])
    setViewId(v.id)
  }
  const removeView = (id: string) => {
    if (views.length <= 1) return
    draft.update('views', views.filter(v => v.id !== id))
    setViewId(null)
  }
  // Manual order only exists while the view has no sorts; filtered-out rows keep their keys.
  const moveRow = async (id: string, target: string, side: 'before' | 'after') => {
    if (!rows) return
    const to = { parentId: colId, ...neighbours(rows.map(r => r.id), id, target, side) }
    setRows(reorder(rows, id, target, side))
    try { await movePage(id, to) } catch { void loadRows() }
  }
  const [addRow, adding] = useOnce(async () => {
    navigate(`/p/${createPageOptimistic(colId, 'page')}`)
  })

  return (
    <div className="min-h-full" data-myo-tree={colId}>
      <PageStyles draft={draft} />
      <TopBar draft={draft} room={room} />
      <ConflictBanner draft={draft} />
      <PageCover draft={draft} />
      <div className="max-w-[min(100%,90rem)] mx-auto px-5 sm:px-10 pt-6 sm:pt-12 pb-32">
        <div className="max-w-3xl">
          <PageIconAndActions draft={draft} />
          <TitleInput draft={draft} placeholder="未命名集合" after={<StaleNote state={stale} />} />
          <div className="mt-2 mb-4 flex items-center gap-3">
            <PublishRow draft={draft} />
            {!showDesc && <button onClick={() => setShowDesc(true)} className="text-[13px] text-muted hover:text-ink">+ 描述</button>}
          </div>
          {showDesc && <div className="mb-8"><PageBody draft={draft} room={room} emptyHint="集合描述…" /></div>}
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-line mb-1">
          {views.map(v => (
            <div key={v.id} className={cx('group flex items-center h-9 px-2 -mb-px border-b-2 text-[13.5px] cursor-pointer', v.id === view?.id ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink')}
              onClick={() => setViewId(v.id)}>
              {v.type === 'table' ? <Table2 size={14} className="mr-1.5" /> : <LayoutGrid size={14} className="mr-1.5" />}
              {v.id === view?.id
                ? <input value={v.name} onChange={e => updateView({ ...v, name: e.target.value })} className="bg-transparent outline-none w-[6em]" />
                : v.name}
              {views.length > 1 && v.id === view?.id && <button onClick={e => { e.stopPropagation(); removeView(v.id) }} className="ml-1 text-muted hover:text-danger opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100"><X size={12} /></button>}
            </div>
          ))}
          <Button size="sm" className="ml-1" onClick={() => addView('table')} title="新建表格视图"><Plus size={13} /><Table2 size={13} /></Button>
          <Button size="sm" onClick={() => addView('gallery')} title="新建画廊视图"><Plus size={13} /><LayoutGrid size={13} /></Button>
          <div className="ml-auto flex flex-wrap items-center gap-1 max-sm:w-full max-sm:justify-end max-sm:py-1">
            {view && <ViewToolbar view={view} schema={schema} onChange={updateView} panel={panel} onPanel={setPanel} />}
            <Button size="sm" onClick={() => setSchemaOpen(true)}><Settings2 size={14} /> 属性</Button>
            <Button size="sm" variant="solid" disabled={adding} onClick={() => void addRow()}>{adding ? <Spinner /> : <Plus size={14} />} 新建</Button>
          </div>
        </div>

        {rowLoad.skeleton && (view?.type === 'gallery' ? <GallerySkeleton /> : <div className="pt-3"><RowsSkeleton /></div>)}
        <div className={rowLoad.reveal}>
        {shown && view?.type === 'table' && <TableView rows={shown} schema={schema} view={view} collectionId={colId} onViewChange={updateView} onMove={view.sorts.length ? undefined : moveRow} locked={locked} host={host} openFilters={() => setPanel('filter')} />}
        {shown && view?.type === 'gallery' && <GalleryView rows={shown} schema={schema} view={view} onMove={view.sorts.length || locked ? undefined : moveRow} />}
        {shown && <div ref={sentinel} className="mt-2 flex items-center gap-2 text-xs text-muted">
          {counts.total} 项{counts.all !== counts.total ? ` · 共 ${counts.all} 项` : ''}
          {shown.length < counts.total && (loadingMore ? <Spinner /> : <button onClick={() => void loadMore()} className="hover:text-ink">已显示 {shown.length} 项，加载更多</button>)}
        </div>}
        </div>
      </div>
      <SchemaEditor open={schemaOpen} onClose={() => setSchemaOpen(false)} host={host} view={view} onViewChange={updateView} />
    </div>
  )
}
