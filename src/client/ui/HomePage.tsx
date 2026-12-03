import { Link } from 'react-router'
import { FileText, Table2 } from 'lucide-react'
import { loadMore, useChildren, useCurrentWorkspace } from '../store'
import { PageIcon } from './doc/PageMedia'

export function HomePage() {
  const ws = useCurrentWorkspace()
  const list = useChildren(null)
  const roots = list?.nodes ?? []
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 pb-20">
      <h1 className="font-serif text-3xl font-semibold tracking-wide mb-2">{ws?.name ?? ''}</h1>
      <p className="text-muted mb-12">按 <kbd className="px-1.5 py-0.5 rounded bg-sunken text-xs">⌘K</kbd> 搜索页面。</p>
      <div className="grid grid-cols-2 gap-3">
        {roots.map(n => (
          <Link key={n.id} to={`/p/${n.id}`} className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 hover:border-line-strong transition-colors">
            {n.icon ? <PageIcon icon={n.icon} size={17} /> : n.kind === 'collection' ? <Table2 size={16} className="text-muted" /> : <FileText size={16} className="text-muted" />}
            <span className="truncate">{n.title || '未命名'}</span>
            <span className="ml-auto text-xs text-muted">{n.children} 项</span>
          </Link>
        ))}
      </div>
      {list?.next && <button onClick={() => void loadMore(null)} className="mt-3 text-sm text-muted hover:text-ink">显示更多</button>}
    </div>
  )
}
