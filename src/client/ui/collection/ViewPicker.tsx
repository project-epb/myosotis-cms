import { useEffect, useState } from 'react'
import { Table2, LayoutGrid } from 'lucide-react'
import { api, type PageData } from '../../api'
import { useTree } from '../../store'
import { Modal } from '../primitives'

/** Pick a collection, then one of its views, to embed as `::view{#id}`. */
export function ViewPicker({ open, onClose, onPick }: { open: boolean, onClose: () => void, onPick: (viewId: string) => void }) {
  const tree = useTree()
  const [col, setCol] = useState<string | null>(null)
  const [data, setData] = useState<PageData | null>(null)
  useEffect(() => { if (!open) { setCol(null); setData(null) } }, [open])
  useEffect(() => { if (col) api<PageData>(`/api/pages/${col}`).then(setData) }, [col])
  const collections = tree.filter(n => n.kind === 'collection')

  return (
    <Modal open={open} onClose={onClose} title={col ? '选择视图' : '选择集合'}>
      <ul className="px-2 pb-3 max-h-[50vh] overflow-y-auto scroll-thin">
        {!col && collections.map(c => (
          <li key={c.id}><button onClick={() => setCol(c.id)} className="w-full text-left flex items-center gap-2 px-3 py-1.5 rounded hover:bg-sunken text-sm"><Table2 size={14} className="text-muted" />{c.title || '未命名'}</button></li>
        ))}
        {!col && !collections.length && <li className="px-3 py-2 text-sm text-muted">还没有集合</li>}
        {col && !data && <li className="px-3 py-2 text-sm text-muted">加载中…</li>}
        {col && data?.slots.views?.map(v => (
          <li key={v.id}><button onClick={() => onPick(v.id)} className="w-full text-left flex items-center gap-2 px-3 py-1.5 rounded hover:bg-sunken text-sm">
            {v.type === 'table' ? <Table2 size={14} className="text-muted" /> : <LayoutGrid size={14} className="text-muted" />}{v.name}
          </button></li>
        ))}
      </ul>
    </Modal>
  )
}
