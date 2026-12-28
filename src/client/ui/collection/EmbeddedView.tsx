import { useEffect, useReducer, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api, ApiError, type ViewData } from '../../api'
import { cachedView, fetchView, rememberHeight, storeView, viewFresh, viewHeight, viewsFromCopy } from '../../viewCache'
import { onFaceSet } from '../../imageSizes'
import { useNear } from '../lazy'
import { RowsSkeleton } from '../skeletons'
import { TableView } from './TableView'
import { GalleryView } from './GalleryView'
import { BoardView } from './BoardView'
import { ViewIcon } from './ViewIcon'
import { StaleNote, type Staleness } from './StaleNote'

/** Frame and heading around the placeholder's rows, and one row, in px. */
const FRAME = 48, ROW = 41

/** `::view{#id}` inside a body, loaded when it comes near the visible area. Read-only; the collection page is where views are edited. */
export function EmbeddedView({ viewId, onGone }: { viewId: string, /** It does not exist, or the reader may not see it. */ onGone?: () => void }) {
  const [data, setData] = useState<ViewData | null>(() => cachedView(viewId))
  const [error, setError] = useState('')
  const [stale, setStale] = useState<Staleness>(null)
  const [more, setMore] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const near = useNear(box)
  // Its rows say where their pictures are cropped.
  const [faces, reread] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onFaceSet(reread), [])
  useEffect(() => {
    if (!near || viewFresh(viewId)) return
    let live = true
    setStale('checking')
    void viewsFromCopy([viewId]).then(() => { if (live) setData(d => d ?? cachedView(viewId)) })
    fetchView(viewId).then(d => { if (live) { setData(d); setError(''); setStale(null) } }).catch(e => {
      const gone = e instanceof ApiError && e.status === 404
      if (live) setStale('failed')
      if (live && gone) onGone?.()
      // A failed refresh keeps the rows already shown, unless the view is gone.
      if (live && (gone || !cachedView(viewId))) setError(gone ? '视图不存在或已删除' : '视图加载失败')
    })
    return () => { live = false }
  }, [near, viewId, faces])
  const loaded = !!data?.view && !error
  useEffect(() => {
    const el = box.current
    if (!el || !loaded) return
    const ro = new ResizeObserver(() => rememberHeight(viewId, el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [loaded, viewId])
  const loadMore = async () => {
    if (!data) return
    setMore(true)
    try {
      const next = await api<ViewData>(`/api/views/${viewId}?offset=${data.rows.length}&total=${data.total}&all=${data.all}`)
      const have = new Set(data.rows.map(r => r.id))
      const all = { ...next, rows: [...data.rows, ...next.rows.filter(r => !have.has(r.id))], titles: { ...data.titles, ...next.titles } }
      storeView(viewId, all)
      setData(all)
    } catch { setError('视图加载失败') } finally { setMore(false) }
  }

  if (error) return <div className="not-prose rounded-lg border border-dashed border-danger/50 px-4 py-3 text-sm text-danger">{error}（{viewId}）</div>
  if (!data || !data.view) {
    const height = viewHeight(viewId) ?? FRAME + 10 * ROW
    return (
      <div ref={box} style={{ height }} className="not-prose overflow-hidden rounded-lg border border-line bg-surface/60 px-3 pt-9">
        <RowsSkeleton rows={Math.min(30, Math.max(1, Math.floor((height - FRAME) / ROW)))} />
      </div>
    )
  }
  return (
    <div ref={box} className="not-prose rounded-lg border border-line bg-surface/60 px-3 pt-2 pb-3">
      <Link to={`/p/${data.collection.id}`} className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink mb-1 mr-2">
        <ViewIcon type={data.view.type} size={13} />
        {data.collection.title || '未命名集合'} · {data.view.name}
      </Link>
      <StaleNote state={stale} />
      {data.view.type === 'table'
        ? <TableView rows={data.rows} schema={data.schema} view={data.view} collectionId={data.collection.id} readOnly />
        : data.view.type === 'board'
          ? <BoardView rows={data.rows} schema={data.schema} view={data.view} />
          : <GalleryView rows={data.rows} schema={data.schema} view={data.view} />}
      {data.rows.length < data.total && (data.view.type === 'board' ? <p className="mt-1 text-xs text-muted">共 {data.total} 项，看板只显示前 {data.rows.length} 项</p> : (
        <button disabled={more} onClick={() => void loadMore()} className="mt-2 text-xs text-muted hover:text-ink disabled:opacity-60">
          {more ? '加载中…' : `已显示 ${data.rows.length} / ${data.total} 项，加载更多`}
        </button>
      ))}
    </div>
  )
}
