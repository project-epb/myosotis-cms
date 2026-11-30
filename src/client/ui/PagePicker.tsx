import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Table2, X } from 'lucide-react'
import { useTree, ancestors, recentVisits } from '../store'
import { IconButton, Modal, cx } from './primitives'
import { api } from '../api'
import { PageIcon } from './doc/PageMedia'

interface Hit { id: string, title: string, kind: string, snippet?: string, group?: string }

/**
 * Title search over the local tree, used for ⌘K, mentions and moving. With `fullText`, body matches
 * from the server follow the title matches.
 */
export function PagePicker({ open, onClose, onPick, title, placeholder, filter, fullText }: {
  open: boolean
  /** Omit where the input says it all (search): the close button then sits beside the input. */
  title?: string
  onClose: () => void
  onPick: (id: string) => void
  placeholder?: string
  filter?: (node: { id: string, parentId: string | null, kind: string }) => boolean
  fullText?: boolean
}) {
  const [bodyHits, setBodyHits] = useState<Hit[]>([])
  const tree = useTree()
  const iconOf = useMemo(() => new Map(tree.map(n => [n.id, n.icon])), [tree])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 0) } }, [open])

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const pool = filter ? tree.filter(filter) : tree
    if (!needle) {
      // Nothing typed: what you were just looking at, then what changed lately.
      const byId = new Map(pool.map(n => [n.id, n]))
      const recent = recentVisits().map(id => byId.get(id)).filter((n): n is NonNullable<typeof n> => !!n).slice(0, 8)
      const seenIds = new Set(recent.map(n => n.id))
      const updated = [...pool].filter(n => !seenIds.has(n.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30)
      return [...recent.map((n, i) => ({ ...n, group: i === 0 ? '最近访问' : undefined })), ...updated.map((n, i) => ({ ...n, group: i === 0 ? '最近更新' : undefined }))] as Hit[]
    }
    const scored = pool.map(n => {
      const t = (n.title || '未命名').toLowerCase()
      const score = !needle ? 1 : t === needle ? 100 : t.startsWith(needle) ? 50 : t.includes(needle) ? 10 : 0
      return { n, score }
    }).filter(x => x.score > 0)
    scored.sort((a, b) => b.score - a.score)
    const titleHits: Hit[] = scored.slice(0, 50).map(x => x.n)
    const seen = new Set(titleHits.map(h => h.id))
    return [...titleHits, ...bodyHits.filter(h => !seen.has(h.id))]
  }, [q, tree, filter, bodyHits])

  useEffect(() => {
    setBodyHits([])
    const needle = q.trim()
    if (!fullText || !open || !needle) return
    let stale = false
    const timer = setTimeout(() => {
      api<{ id: string, title: string, kind: string, snippet: string }[]>(`/api/search?q=${encodeURIComponent(needle)}`)
        .then(r => { if (!stale) setBodyHits(r.filter(h => h.snippet)) })
        .catch(() => {})
    }, 200)
    return () => { stale = true; clearTimeout(timer) }
  }, [q, fullText, open])

  return (
    <Modal open={open} onClose={onClose} title={title} top closeButton={false}>
      <div className={cx('px-2 pb-2', !title && 'pt-2')}>
        <div className="flex items-center gap-1">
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
          className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-sunken text-[15px] outline-none placeholder:text-muted"
        />
        {!title && <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="size-9 shrink-0"><X size={17} /></IconButton>}
        </div>
        <ul className="mt-2 max-h-[50vh] overflow-y-auto scroll-thin">
          {results.map((n, i) => {
            const path = ancestors(n.id).map(a => a.title || '未命名').join(' / ')
            return (
              <li key={n.id}>
                {n.group && <div className="px-3 pt-2 pb-1 text-[11px] text-muted">{n.group}</div>}
                <button
                  onMouseEnter={() => setSel(i)}
                  onClick={() => onPick(n.id)}
                  className={cx('w-full text-left px-3 py-1.5 rounded-md', i === sel ? 'bg-accent-soft' : 'hover:bg-sunken')}
                >
                  <span className="flex items-center gap-2">
                    {iconOf.get(n.id) ? <PageIcon icon={iconOf.get(n.id)} size={15} /> : n.kind === 'collection' ? <Table2 size={14} className="text-muted shrink-0" /> : <FileText size={14} className="text-muted shrink-0" />}
                    <span className="truncate text-sm">{n.title || '未命名'}</span>
                    {path && <span className="ml-auto truncate text-xs text-muted max-w-[45%]">{path}</span>}
                  </span>
                  {n.snippet && <Snippet text={n.snippet} needle={q.trim()} />}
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

function Snippet({ text, needle }: { text: string, needle: string }) {
  const at = text.toLowerCase().indexOf(needle.toLowerCase())
  return (
    <span className="block mt-0.5 pl-[22px] text-xs text-muted line-clamp-2">
      {at < 0 ? text : <>{text.slice(0, at)}<mark className="bg-accent-soft text-ink rounded-sm">{text.slice(at, at + needle.length)}</mark>{text.slice(at + needle.length)}</>}
    </span>
  )
}
