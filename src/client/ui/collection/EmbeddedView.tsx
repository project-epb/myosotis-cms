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
  useEffect(() => {
    api<ViewData>(`/api/views/${viewId}`).then(setData).catch(e => setError(e instanceof ApiError && e.status === 404 ? '视图不存在或已删除' : '视图加载失败'))
  }, [viewId])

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
    </div>
  )
}
