import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Plus, Settings2, Table2, LayoutGrid, X } from 'lucide-react'
import { api, movePage, newId, type ViewData, type ViewRow } from '../../api'
import { neighbours, reorder } from '../dnd'
import { refreshTree, createPageOptimistic } from '../../store'
import { applyView } from '@/shared/view'
import { COVER_FROM_BODY, type ViewDef } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { ConflictBanner, PublishRow, TitleInput, TopBar } from '../doc/PageChrome'
import { PageBody, useDraftRoom } from '../doc/BodyEditor'
import { PageCover, PageIconAndActions } from '../doc/PageMedia'
import { Button, Spinner, cx, useOnce } from '../primitives'
import { TableView } from './TableView'
import { GalleryView } from './GalleryView'
import { GallerySkeleton, RowsSkeleton, useLoading } from '../skeletons'
import { ViewToolbar } from './ViewToolbar'
import { SchemaEditor } from './SchemaEditor'
import { onLive } from '../../live'

export function CollectionPage({ draft }: { draft: Draft }) {
  const colId = draft.data!.page.id
  const schema = draft.draft.schema ?? { properties: [] }
  const views = draft.draft.views ?? []
  const [viewId, setViewId] = useState<string | null>(() => localStorage.getItem(`view:${colId}`))
  const view = views.find(v => v.id === viewId) ?? views[0]
  const [rows, setRows] = useState<ViewRow[] | null>(null)
  const [schemaOpen, setSchemaOpen] = useState(false)
  const [showDesc, setShowDesc] = useState(() => !!(draft.data!.slots.main ?? '').trim())
  const navigate = useNavigate()
  // Opened only while the description shows: most collections have none, and a room is a Durable Object.
  const room = useDraftRoom(draft, showDesc)

  const loadRows = useCallback(async () => {
    const data = await api<ViewData>(`/api/collections/${colId}/rows?raw=1`)
    setRows(data.rows)
  }, [colId])
  useEffect(() => { void loadRows() }, [loadRows])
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

  // Filters and sorts are evaluated locally so unsaved view edits preview instantly.
  const shown = useMemo(() => rows ? applyView(rows, schema, view) : null, [rows, schema, view])
  const rowLoad = useLoading(!shown)

  const updateView = (next: ViewDef) => draft.update('views', views.map(v => v.id === next.id ? next : v))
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
    if (!rows || !shown) return
    const to = { parentId: colId, ...neighbours(shown.map(r => r.id), id, target, side) }
    setRows(reorder(rows, id, target, side))
    try { await movePage(id, to) } catch { void loadRows() }
  }
  const [addRow, adding] = useOnce(async () => {
    navigate(`/p/${createPageOptimistic(colId, 'page')}`)
  })

  return (
    <div className="min-h-full">
      <TopBar draft={draft} room={room} />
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
            {view && <ViewToolbar view={view} schema={schema} onChange={updateView} />}
            <Button size="sm" onClick={() => setSchemaOpen(true)}><Settings2 size={14} /> 属性</Button>
            <Button size="sm" variant="solid" disabled={adding} onClick={() => void addRow()}>{adding ? <Spinner /> : <Plus size={14} />} 新建</Button>
          </div>
        </div>

        {rowLoad.skeleton && (view?.type === 'gallery' ? <GallerySkeleton /> : <div className="pt-3"><RowsSkeleton /></div>)}
        <div className={rowLoad.reveal}>
        {shown && view?.type === 'table' && <TableView rows={shown} schema={schema} view={view} collectionId={colId} onViewChange={updateView} onMove={view.sorts.length ? undefined : moveRow} />}
        {shown && view?.type === 'gallery' && <GalleryView rows={shown} schema={schema} view={view} onMove={view.sorts.length ? undefined : moveRow} />}
        {shown && <div className="mt-2 text-xs text-muted">{shown.length} 项{rows && shown.length !== rows.length ? ` · 共 ${rows.length} 项` : ''}</div>}
        </div>
      </div>
      <SchemaEditor open={schemaOpen} onClose={() => setSchemaOpen(false)} schema={schema} collectionId={colId}
        onChange={next => {
          draft.update('schema', next)
          // New properties appear in the current view right away.
          if (view) {
            const added = next.properties.filter(p => !schema.properties.some(o => o.id === p.id)).map(p => p.id)
            const removed = new Set(schema.properties.filter(p => !next.properties.some(n => n.id === p.id)).map(p => p.id))
            if (added.length || removed.size) {
              draft.update('views', views.map(v => ({
                ...v,
                columns: [...v.columns.filter(c => !removed.has(c)), ...(v.id === view.id ? added : [])],
                filters: v.filters.filter(f => !removed.has(f.property)),
                sorts: v.sorts.filter(s => !removed.has(s.property)),
              })))
            }
          }
        }} />
    </div>
  )
}
