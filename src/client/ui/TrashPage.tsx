import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { FileText, RotateCcw, Table2, Trash2 } from 'lucide-react'
import { api } from '../api'
import { refreshTree, wsApi } from '../store'
import { RowsSkeleton, useLoading } from './skeletons'
import { Button, Modal, formatTime } from './primitives'

interface TrashEntry { id: string, title: string, kind: 'page' | 'collection', deletedAt: number, count: number }

export function TrashPage() {
  const [items, setItems] = useState<TrashEntry[] | null>(null)
  const trashLoad = useLoading(!items)
  const [purging, setPurging] = useState<TrashEntry | null>(null)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const load = () => api<TrashEntry[]>(wsApi('/trash')).then(setItems)
  useEffect(() => { void load() }, [])

  const restore = async (e: TrashEntry) => {
    try {
      await api(`/api/trash/${e.id}/restore`, { body: {} })
      await refreshTree()
      navigate(`/p/${e.id}`)
    } catch (err) { setError(err instanceof Error ? err.message : '恢复失败') }
  }
  const purge = async (e: TrashEntry) => {
    setPurging(null)
    try {
      await api(`/api/trash/${e.id}`, { method: 'DELETE' })
      void load()
    } catch (err) { setError(err instanceof Error ? err.message : '删除失败') }
  }

  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      <h1 className="font-serif text-2xl font-semibold tracking-wide mb-1">回收站</h1>
      <p className="text-[13px] text-muted mb-6">删除的页面会连同子页面一起放在这里。恢复后回到原来的位置；原来的上级页面也被删除了的话，恢复到顶层。</p>
      {error && <div className="mb-4 rounded bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
      {trashLoad.skeleton && <RowsSkeleton />}
      {items && !items.length && <div className="text-sm text-muted">回收站是空的</div>}
      <ul className={`divide-y divide-line border-y border-line empty:border-0 ${trashLoad.reveal}`}>
        {items?.map(e => (
          <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
            {e.kind === 'collection' ? <Table2 size={15} className="text-muted shrink-0" /> : <FileText size={15} className="text-muted shrink-0" />}
            <span className="flex-1 min-w-0 truncate">{e.title || <span className="text-muted">未命名</span>}</span>
            <span className="text-xs text-muted tabular-nums">{e.count > 1 ? `含 ${e.count - 1} 个子页面 · ` : ''}删除于 {formatTime(e.deletedAt)}</span>
            <span className="flex gap-1">
              <Button size="sm" variant="outline" onClick={() => void restore(e)}><RotateCcw size={13} /> 恢复</Button>
              <Button size="sm" variant="danger" onClick={() => setPurging(e)} title="彻底删除"><Trash2 size={13} /></Button>
            </span>
          </li>
        ))}
      </ul>
      <Modal open={!!purging} onClose={() => setPurging(null)} title="彻底删除？">
        <div className="px-5 pb-4 text-sm text-ink-soft">
          「{purging?.title || '未命名'}」{purging && purging.count > 1 ? `和它的 ${purging.count - 1} 个子页面` : ''}会连同所有历史版本一起删除，无法恢复。只被它们引用的文件会出现在孤儿文件列表里。
        </div>
        <div className="px-5 pb-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setPurging(null)}>取消</Button>
          <Button variant="solid" className="bg-danger" onClick={() => purging && void purge(purging)}>彻底删除</Button>
        </div>
      </Modal>
    </div>
  )
}
