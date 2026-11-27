import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Table2 } from 'lucide-react'
import { useTree, ancestors } from '../store'
import { Modal, cx } from './primitives'

/** Fuzzy-ish title search over the whole tree. Used for ⌘K and for inserting page mentions. */
export function PagePicker({ open, onClose, onPick, placeholder, filter }: {
  open: boolean
  onClose: () => void
  onPick: (id: string) => void
  placeholder?: string
  filter?: (node: { id: string, parentId: string | null, kind: string }) => boolean
}) {
  const tree = useTree()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 0) } }, [open])

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const pool = filter ? tree.filter(filter) : tree
    const scored = pool.map(n => {
      const t = (n.title || '未命名').toLowerCase()
      const score = !needle ? 1 : t === needle ? 100 : t.startsWith(needle) ? 50 : t.includes(needle) ? 10 : 0
      return { n, score }
    }).filter(x => x.score > 0)
    scored.sort((a, b) => b.score - a.score)
    return scored.slice(0, 50).map(x => x.n)
  }, [q, tree, filter])

  return (
    <Modal open={open} onClose={onClose}>
      <div className="p-2">
        <input
          ref={inputRef}
          value={q}
          onChange={e => { setQ(e.target.value); setSel(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, results.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)) }
            if (e.key === 'Enter' && results[sel]) { e.preventDefault(); onPick(results[sel].id) }
          }}
          placeholder={placeholder ?? '搜索页面…'}
          className="w-full h-10 px-3 rounded-lg bg-sunken text-[15px] outline-none placeholder:text-muted"
        />
        <ul className="mt-2 max-h-[50vh] overflow-y-auto scroll-thin">
          {results.map((n, i) => {
            const path = ancestors(n.id).map(a => a.title || '未命名').join(' / ')
            return (
              <li key={n.id}>
                <button
                  onMouseEnter={() => setSel(i)}
                  onClick={() => onPick(n.id)}
                  className={cx('w-full text-left flex items-center gap-2 px-3 py-1.5 rounded-md', i === sel ? 'bg-accent-soft' : 'hover:bg-sunken')}
                >
                  {n.kind === 'collection' ? <Table2 size={14} className="text-muted shrink-0" /> : <FileText size={14} className="text-muted shrink-0" />}
                  <span className="truncate text-sm">{n.title || '未命名'}</span>
                  {path && <span className="ml-auto truncate text-xs text-muted max-w-[45%]">{path}</span>}
                </button>
              </li>
            )
          })}
          {!results.length && <li className="px-3 py-2 text-sm text-muted">没有匹配的页面</li>}
        </ul>
      </div>
    </Modal>
  )
}
