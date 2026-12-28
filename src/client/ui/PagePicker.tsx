import { useEffect, useMemo, useRef, useState } from 'react'
import { chainOf, nodeOf, recentVisits, titleOf, useCurrentWorkspace, useNodes, useTreeVersion, wsApi } from '../store'
import { Modal, cx } from './primitives'
import { api } from '../api'
import { NodeIcon, ModelSuffix } from './doc/PageMedia'

export interface Hit {
  id: string, title: string, kind: string, parentId: string | null, icon: string | null, isPublic: boolean, contentModel?: string
  /** Ancestor titles, root first. */
  path?: string[]
  snippet?: string, inTitle?: boolean, group?: string
}

const inWorkspace = (workspace: string | undefined, path: string) => workspace ? `/api/workspaces/${workspace}${path}` : wsApi(path)

/** Pages whose title matches, for completing one while writing; with nothing typed, those changed lately. */
export const pagesTitled = (q: string): Promise<Hit[]> => q
  ? api<Hit[]>(wsApi(`/search?q=${encodeURIComponent(q)}`)).then(hits => hits.filter(h => h.inTitle))
  : api<Hit[]>(wsApi('/recent'))

/**
 * Page search for ⌘K, mentions, moving and settings, answered by the server: titles first (exact, then
 * starting with the query, then containing it), then, with `fullText`, body matches. With nothing typed it
 * lists pages visited lately in this browser and the workspace's latest changes.
 */
export function PagePicker({ open, onClose, onPick, title, placeholder, filter, fullText, scope, workspace }: {
  open: boolean
  /** Omit where the input says it all (search); untitled, it has no close button (Escape or the backdrop). */
  title?: string
  onClose: () => void
  onPick: (id: string) => void
  placeholder?: string
  filter?: (node: { id: string, parentId: string | null, kind: string, isPublic: boolean, contentModel?: string }) => boolean
  fullText?: boolean
  /** The page being viewed: offers searching only below it (off until turned on). */
  scope?: string
  /** Search this workspace rather than the current one. */
  workspace?: string
}) {
  const [q, setQ] = useState('')
  const [scoped, setScoped] = useState(false)
  useTreeVersion()
  const [sel, setSel] = useState(0)
  const [hits, setHits] = useState<Hit[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const recent = useRecentPages(open, workspace)

  useEffect(() => { if (open) { setQ(''); setSel(0); setScoped(false); setTimeout(() => inputRef.current?.focus(), 0) } }, [open])
  const under = scope && scoped ? scope : undefined
  const at = (path: string) => inWorkspace(workspace, path)
  useEffect(() => {
    const needle = q.trim()
    if (!open || !needle) { setHits([]); return }
    let stale = false
    const timer = setTimeout(() => {
      api<Hit[]>(at(`/search?q=${encodeURIComponent(needle)}${under ? `&under=${under}` : ''}`))
        .then(r => { if (!stale) { setHits(fullText ? r : r.filter(h => h.inTitle).map(h => ({ ...h, snippet: undefined }))); setSel(0) } })
        .catch(() => {})
    }, 150)
    return () => { stale = true; clearTimeout(timer) }
  }, [q, fullText, open, under, workspace])

  const results = useMemo(() => {
    const keep = (h: Hit) => !filter || filter(h)
    if (q.trim()) return hits.filter(keep)
    // Nothing typed: what you were just looking at, then what changed lately.
    const visited = recent.visited.filter(keep), updated = recent.updated.filter(keep)
    return [...visited.map((n, i) => ({ ...n, group: i === 0 ? '最近访问' : undefined })), ...updated.map((n, i) => ({ ...n, group: i === 0 ? '最近更新' : undefined }))]
  }, [q, hits, recent, filter])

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
        {scope && (
          <button type="button" onClick={() => { setScoped(s => !s); inputRef.current?.focus() }} title={scoped ? '改为搜索整个工作区' : '只搜这个页面下的子页面'}
            className={cx('shrink-0 max-w-44 h-8 px-2.5 rounded-md text-xs truncate border', scoped ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>
            {scoped ? `仅在「${titleOf(scope) || '未命名'}」下` : '仅此页面下'}
          </button>
        )}
        </div>
        <ul className="mt-2 max-h-[50vh] overflow-y-auto scroll-thin">
          {results.map((n, i) => (
            <li key={n.id}>
              {n.group && <div className="px-3 pt-2 pb-1 text-[11px] text-muted">{n.group}</div>}
              <button
                onMouseEnter={() => setSel(i)}
                onClick={() => onPick(n.id)}
                className={cx('w-full text-left px-3 py-1.5 rounded-md', i === sel ? 'bg-accent-soft' : 'hover:bg-sunken')}
              >
                <PageLine hit={n} />
                {n.snippet && <Snippet text={n.snippet} needle={q.trim()} />}
              </button>
            </li>
          ))}
          {!results.length && <li className="px-3 py-2 text-sm text-muted">{q.trim() ? '没有匹配的页面' : '还没有页面'}</li>}
        </ul>
      </div>
    </Modal>
  )
}

/**
 * What the palette lists with nothing typed: pages visited lately in this browser, then the workspace's latest
 * changes not among them. Read while `active`; the latest changes are asked for each time it turns on.
 */
export function useRecentPages(active: boolean, workspace?: string): { visited: Hit[], updated: Hit[] } {
  const [latest, setLatest] = useState<Hit[]>([])
  const ws = useCurrentWorkspace()?.id
  // Asked for once the workspace is known: entries are fetched from it, and a switch brings other pages.
  // Visits are remembered for the current workspace only.
  const ids = useMemo(() => active && ws && (!workspace || workspace === ws) ? recentVisits().slice(0, 8) : [], [active, ws, workspace])
  useNodes(ids)
  const version = useTreeVersion()
  useEffect(() => {
    if (!active || !ws) return
    let stale = false
    setLatest([])
    api<Hit[]>(inWorkspace(workspace, '/recent')).then(r => { if (!stale) setLatest(r) }).catch(() => {})
    return () => { stale = true }
  }, [active, ws, workspace])
  return useMemo(() => {
    const visited: Hit[] = ids.map(id => nodeOf(id)).filter((n): n is NonNullable<typeof n> => !!n)
      .map(n => ({ ...n, path: chainOf(n.id)?.map(a => titleOf(a) || '未命名') }))
    const seen = new Set(visited.map(n => n.id))
    return { visited, updated: latest.filter(n => !seen.has(n.id)) }
  }, [ids, latest, version])
}

/** One page in a list of results: icon, title and, on the right, where it sits. */
export function PageLine({ hit }: { hit: Hit }) {
  const path = hit.path?.map(t => t || '未命名').join(' / ')
  return (
    <span className="flex items-center gap-2">
      <NodeIcon node={hit} />
      <span className="min-w-0 flex text-sm"><span className="truncate">{hit.title || '未命名'}</span><ModelSuffix node={hit} /></span>
      {path && <span className="ml-auto truncate text-xs text-muted max-w-[45%]">{path}</span>}
    </span>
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
