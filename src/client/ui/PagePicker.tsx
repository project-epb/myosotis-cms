import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Table2 } from 'lucide-react'
import { chainOf, nodeOf, recentVisits, titleOf, useNodes, useTreeVersion, wsApi } from '../store'
import { Modal, cx } from './primitives'
import { api } from '../api'
import { PageIcon } from './doc/PageMedia'

interface Hit {
  id: string, title: string, kind: string, parentId: string | null, icon: string | null, isPublic: boolean
  /** Ancestor titles, root first. */
  path?: string[]
  snippet?: string, inTitle?: boolean, group?: string
}

/**
 * Page search for ⌘K, mentions, moving and settings, answered by the server: titles first (exact, then
 * starting with the query, then containing it), then, with `fullText`, body matches. With nothing typed it
 * lists pages visited lately in this browser and the workspace's latest changes.
 */
export function PagePicker({ open, onClose, onPick, title, placeholder, filter, fullText }: {
  open: boolean
  /** Omit where the input says it all (search); untitled, it has no close button (Escape or the backdrop). */
  title?: string
  onClose: () => void
  onPick: (id: string) => void
  placeholder?: string
  filter?: (node: { id: string, parentId: string | null, kind: string, isPublic: boolean }) => boolean
  fullText?: boolean
}) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [hits, setHits] = useState<Hit[]>([])
  const [updated, setUpdated] = useState<Hit[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const visited = useMemo(() => open ? recentVisits().slice(0, 8) : [], [open])
  useNodes(visited)
  const version = useTreeVersion()

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 0) } }, [open])
  useEffect(() => {
    if (!open) return
    let stale = false
    api<Hit[]>(wsApi('/recent')).then(r => { if (!stale) setUpdated(r) }).catch(() => {})
    return () => { stale = true }
  }, [open])
  useEffect(() => {
    const needle = q.trim()
    if (!open || !needle) { setHits([]); return }
    let stale = false
    const timer = setTimeout(() => {
      api<Hit[]>(wsApi(`/search?q=${encodeURIComponent(needle)}`))
        .then(r => { if (!stale) { setHits(fullText ? r : r.filter(h => h.inTitle).map(h => ({ ...h, snippet: undefined }))); setSel(0) } })
        .catch(() => {})
    }, 150)
    return () => { stale = true; clearTimeout(timer) }
  }, [q, fullText, open])

  const results = useMemo(() => {
    const keep = (h: Hit) => !filter || filter(h)
    if (q.trim()) return hits.filter(keep)
    // Nothing typed: what you were just looking at, then what changed lately.
    const recent = visited.map(id => nodeOf(id)).filter((n): n is NonNullable<typeof n> => !!n)
      .map(n => ({ ...n, path: chainOf(n.id)?.map(a => titleOf(a) || '未命名') })).filter(keep)
    const seen = new Set(recent.map(n => n.id))
    const later = updated.filter(n => !seen.has(n.id)).filter(keep)
    return [...recent.map((n, i) => ({ ...n, group: i === 0 ? '最近访问' : undefined })), ...later.map((n, i) => ({ ...n, group: i === 0 ? '最近更新' : undefined }))] as Hit[]
  }, [q, hits, updated, visited, filter, version])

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
        </div>
        <ul className="mt-2 max-h-[50vh] overflow-y-auto scroll-thin">
          {results.map((n, i) => {
            const path = n.path?.map(t => t || '未命名').join(' / ')
            return (
              <li key={n.id}>
                {n.group && <div className="px-3 pt-2 pb-1 text-[11px] text-muted">{n.group}</div>}
                <button
                  onMouseEnter={() => setSel(i)}
                  onClick={() => onPick(n.id)}
                  className={cx('w-full text-left px-3 py-1.5 rounded-md', i === sel ? 'bg-accent-soft' : 'hover:bg-sunken')}
                >
                  <span className="flex items-center gap-2">
                    {n.icon ? <PageIcon icon={n.icon} size={15} /> : n.kind === 'collection' ? <Table2 size={14} className="text-muted shrink-0" /> : <FileText size={14} className="text-muted shrink-0" />}
                    <span className="truncate text-sm">{n.title || '未命名'}</span>
                    {path && <span className="ml-auto truncate text-xs text-muted max-w-[45%]">{path}</span>}
                  </span>
                  {n.snippet && <Snippet text={n.snippet} needle={q.trim()} />}
                </button>
              </li>
            )
          })}
          {!results.length && <li className="px-3 py-2 text-sm text-muted">{q.trim() ? '没有匹配的页面' : '还没有页面'}</li>}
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
