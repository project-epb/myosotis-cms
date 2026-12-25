import { Link } from 'react-router'
import { Plus, Search } from 'lucide-react'
import { loadMore, useChildren, useCurrentWorkspace } from '../store'
import { NodeIcon, ModelSuffix } from './doc/PageMedia'
import { PageLine, useRecentPages, type Hit } from './PagePicker'
import { useNewTopLevel, useOpenSearch } from './Layout'
import { Spinner, useMediaQuery } from './primitives'
import { childrenLabel } from '@/shared/model'

// Each recent list is cut short here; the search palette shows all of it.
const RECENT_SHOWN = 8

/** The workspace's front door: search, what was visited or changed lately, a new page, and the top-level pages. */
export function HomePage() {
  const ws = useCurrentWorkspace()
  const list = useChildren(null)
  const roots = list?.nodes ?? []
  const openSearch = useOpenSearch()
  const [create, creating] = useNewTopLevel()
  const recent = useRecentPages(true)
  // Only a physical keyboard has ⌘K; touch screens never show the hint.
  const keyboard = useMediaQuery('(hover: hover) and (pointer: fine)')
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-14 sm:pt-24 pb-20">
      <h1 className="font-serif text-3xl font-semibold tracking-wide mb-6">{ws?.name ?? ''}</h1>
      <div className="flex items-center gap-2 mb-8">
        <button onClick={openSearch}
          className="flex-1 min-w-0 flex items-center gap-2 h-10 px-3 rounded-lg bg-sunken text-[15px] text-muted hover:text-ink-soft transition-colors">
          <Search size={15} className="shrink-0" />
          <span className="truncate">搜索标题和正文…</span>
          {keyboard && <kbd className="ml-auto px-1.5 py-0.5 rounded bg-surface text-xs">⌘K</kbd>}
        </button>
        <button disabled={creating} onClick={() => void create('page')}
          className="shrink-0 inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-line bg-surface text-sm text-ink-soft hover:border-line-strong hover:text-ink disabled:opacity-60 transition-colors">
          {creating ? <Spinner /> : <Plus size={15} />} 新建页面
        </button>
      </div>
      <RecentList label="最近访问" hits={recent.visited} />
      <RecentList label="最近更新" hits={recent.updated} more={<Link to="/recent" className="ml-auto hover:text-ink">全部更改</Link>} />
      {roots.length > 0 && <div className="px-3 pb-2 text-[11px] text-muted">顶层页面</div>}
      <div className="grid grid-cols-2 gap-3">
        {roots.map(n => (
          <Link key={n.id} to={`/p/${n.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 hover:border-line-strong transition-colors">
            <NodeIcon node={{ ...n, bodyLen: undefined }} size={17} />
            <span className="min-w-0 flex"><span className="truncate">{n.title || '未命名'}</span><ModelSuffix node={n} /></span>
            <span className="ml-auto text-xs text-muted">{childrenLabel(n.children)} 项</span>
          </Link>
        ))}
      </div>
      {list?.next && <button onClick={() => void loadMore(null)} className="mt-3 text-sm text-muted hover:text-ink">显示更多</button>}
    </div>
  )
}

/** A group of the search palette's empty-query list, rows as links. */
function RecentList({ label, hits, more }: { label: string, hits: Hit[], more?: React.ReactNode }) {
  if (!hits.length) return null
  return (
    <section className="mb-6">
      <div className="flex px-3 pb-1 text-[11px] text-muted">{label}{more}</div>
      <ul>
        {hits.slice(0, RECENT_SHOWN).map(n => (
          <li key={n.id}>
            <Link to={`/p/${n.id}`} className="block px-3 py-1.5 pointer-coarse:py-2.5 rounded-md hover:bg-sunken">
              <PageLine hit={n} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
