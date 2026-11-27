import { useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useNavigate, useParams } from 'react-router'
import { ChevronRight, FileText, Table2, Plus, Settings, Search, PanelLeftClose, PanelLeftOpen, FolderPlus } from 'lucide-react'
import { api, type TreeNode } from '../api'
import { refreshTree, useTree, useTreeLoaded } from '../store'
import { IconButton, cx } from './primitives'
import { PagePicker } from './PagePicker'

export function Layout() {
  const loaded = useTreeLoaded()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'closed')
  const [search, setSearch] = useState(false)
  const navigate = useNavigate()

  useEffect(() => { refreshTree().catch(() => {}) }, [])
  useEffect(() => { localStorage.setItem('sidebar', collapsed ? 'closed' : 'open') }, [collapsed])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true) }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); setCollapsed(c => !c) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex h-full">
      <aside className={cx('shrink-0 border-r border-line bg-sunken/60 flex flex-col transition-[width] duration-200 overflow-hidden', collapsed ? 'w-0 border-r-0' : 'w-64')}>
        <div className="h-12 flex items-center gap-1 px-3 shrink-0">
          <NavLink to="/" className="font-serif text-[15px] font-semibold tracking-wide text-ink mr-auto pl-1">sili</NavLink>
          <IconButton title="搜索 (⌘K)" onClick={() => setSearch(true)}><Search size={15} /></IconButton>
          <IconButton title="收起侧边栏 (⌘\)" onClick={() => setCollapsed(true)}><PanelLeftClose size={15} /></IconButton>
        </div>
        <nav className="flex-1 overflow-y-auto scroll-thin px-2 pb-4">
          {loaded ? <Tree /> : <div className="px-2 text-sm text-muted">加载中…</div>}
        </nav>
        <div className="border-t border-line p-2 flex items-center gap-1 shrink-0">
          <NewTopLevel />
          <NavLink to="/settings" className={({ isActive }) => cx('ml-auto inline-flex items-center gap-1.5 h-7 px-2 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink', isActive && 'bg-sunken text-ink')}>
            <Settings size={14} /> 设置
          </NavLink>
        </div>
      </aside>
      <main className="flex-1 min-w-0 overflow-y-auto scroll-thin relative">
        {collapsed && (
          <IconButton className="fixed top-3 left-3 z-30 bg-surface/80 backdrop-blur" title="展开侧边栏 (⌘\)" onClick={() => setCollapsed(false)}>
            <PanelLeftOpen size={15} />
          </IconButton>
        )}
        <Outlet />
      </main>
      <PagePicker open={search} onClose={() => setSearch(false)} onPick={id => { setSearch(false); navigate(`/p/${id}`) }} placeholder="搜索页面…" />
    </div>
  )
}

function NewTopLevel() {
  const navigate = useNavigate()
  const create = async (kind: 'page' | 'collection') => {
    const { id } = await api<{ id: string }>('/api/pages', { body: { parentId: null, kind, title: '' } })
    await refreshTree()
    navigate(`/p/${id}`)
  }
  return (
    <>
      <button onClick={() => create('page')} className="inline-flex items-center gap-1.5 h-7 px-2 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink"><Plus size={14} /> 新页面</button>
      <IconButton title="新集合" onClick={() => create('collection')}><FolderPlus size={14} /></IconButton>
    </>
  )
}

function Tree() {
  const tree = useTree()
  const children = useMemo(() => {
    const map = new Map<string | null, TreeNode[]>()
    for (const n of tree) {
      const list = map.get(n.parentId) ?? []
      list.push(n)
      map.set(n.parentId, list)
    }
    return map
  }, [tree])
  const roots = children.get(null) ?? []
  if (!roots.length) return <div className="px-2 py-1 text-sm text-muted">还没有页面</div>
  return <ul>{roots.map(n => <TreeItem key={n.id} node={n} childMap={children} depth={0} />)}</ul>
}

function TreeItem({ node, childMap, depth }: { node: TreeNode, childMap: Map<string | null, TreeNode[]>, depth: number }) {
  const { id: activeId } = useParams()
  const kids = childMap.get(node.id) ?? []
  const storageKey = `tree-open:${node.id}`
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) === '1')
  const navigate = useNavigate()
  const active = activeId === node.id
  // Collection members are reached through the collection's views; listing hundreds of rows here is noise.
  const showKids = node.kind !== 'collection'
  const hasKids = showKids && kids.length > 0

  useEffect(() => { localStorage.setItem(storageKey, open ? '1' : '0') }, [open, storageKey])

  const addChild = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const { id } = await api<{ id: string }>('/api/pages', { body: { parentId: node.id, kind: 'page', title: '' } })
    await refreshTree()
    setOpen(true)
    navigate(`/p/${id}`)
  }

  return (
    <li>
      <div
        className={cx('group flex items-center h-7 rounded-md pr-1 cursor-pointer text-[13.5px]', active ? 'bg-accent-soft text-ink' : 'text-ink-soft hover:bg-sunken')}
        style={{ paddingLeft: 4 + depth * 14 }}
        onClick={() => navigate(`/p/${node.id}`)}
      >
        <button
          className={cx('size-5 inline-flex items-center justify-center rounded text-muted hover:bg-line/60', !hasKids && 'invisible')}
          onClick={e => { e.stopPropagation(); setOpen(o => !o) }}
        >
          <ChevronRight size={13} className={cx('transition-transform', open && 'rotate-90')} />
        </button>
        {node.kind === 'collection' ? <Table2 size={14} className="shrink-0 text-muted mr-1.5" /> : <FileText size={14} className="shrink-0 text-muted mr-1.5" />}
        <span className={cx('truncate flex-1', !node.title && 'text-muted')}>{node.title || '未命名'}</span>
        {node.kind === 'collection' && kids.length > 0 && <span className="text-[11px] text-muted mr-1 group-hover:hidden">{kids.length}</span>}
        {showKids && <IconButton className="opacity-0 group-hover:opacity-100 size-5" title="新建子页面" onClick={addChild}><Plus size={13} /></IconButton>}
      </div>
      {hasKids && open && <ul>{kids.map(k => <TreeItem key={k.id} node={k} childMap={childMap} depth={depth + 1} />)}</ul>}
    </li>
  )
}
