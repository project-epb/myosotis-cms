import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Table2, LayoutGrid } from 'lucide-react'
import { api, ApiError, type ViewData } from '../../api'
import { TableView } from './TableView'
import { GalleryView } from './GalleryView'

/** `::view{#id}` inside a body. Read-only; the collection page is where views are edited. */
export function EmbeddedView({ viewId }: { viewId: string }) {
  const [data, setData] = useState<ViewData | null>(null)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  useEffect(() => {
    api<ViewData>(`/api/views/${viewId}`).then(setData).catch(e => setError(e instanceof ApiError && e.status === 404 ? '视图不存在或已删除' : '视图加载失败'))
  }, [viewId])
  const loadMore = async () => {
    if (!data) return
    setMore(true)
    try {
      const next = await api<ViewData>(`/api/views/${viewId}?offset=${data.rows.length}`)
      const have = new Set(data.rows.map(r => r.id))
      setData({ ...next, rows: [...data.rows, ...next.rows.filter(r => !have.has(r.id))], titles: { ...data.titles, ...next.titles } })
    } catch { setError('视图加载失败') } finally { setMore(false) }
  }

  if (error) return <div className="not-prose rounded-lg border border-dashed border-danger/50 px-4 py-3 text-sm text-danger">{error}（{viewId}）</div>
  if (!data || !data.view) return <div className="not-prose rounded-lg border border-line px-4 py-3 text-sm text-muted">加载视图…</div>
  return (
    <div className="not-prose rounded-lg border border-line bg-surface/60 px-3 pt-2 pb-3">
      <Link to={`/p/${data.collection.id}`} className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink mb-1">
        {data.view.type === 'table' ? <Table2 size={13} /> : <LayoutGrid size={13} />}
        {data.collection.title || '未命名集合'} · {data.view.name}
      </Link>
      {data.view.type === 'table'
        ? <TableView rows={data.rows} schema={data.schema} view={data.view} collectionId={data.collection.id} readOnly />
        : <GalleryView rows={data.rows} schema={data.schema} view={data.view} />}
      {data.rows.length < data.total && (
        <button disabled={more} onClick={() => void loadMore()} className="mt-2 text-xs text-muted hover:text-ink disabled:opacity-60">
          {more ? '加载中…' : `已显示 ${data.rows.length} / ${data.total} 项，加载更多`}
        </button>
      )}
    </div>
  )
}
