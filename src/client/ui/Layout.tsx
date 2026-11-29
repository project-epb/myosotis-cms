import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router'
import { ChevronRight, FileText, Table2, Plus, Settings, Search, PanelLeftClose, PanelLeftOpen, FolderPlus, Menu, Trash2, Images } from 'lucide-react'
import { api, movePage, type TreeNode } from '../api'
import { refreshTree, setLocalPosition, useTree, useTreeLoaded, createPageOptimistic } from '../store'
import { draggedId, endDrag, neighbours, registerTouchDrop, startDrag, touchDragProps } from './dnd'
import { IconButton, Spinner, cx, useMediaQuery, useOnce } from './primitives'
import { PagePicker } from './PagePicker'
import { PageIcon } from './doc/PageMedia'
import { ulid } from 'ulid'
import { keyBetween } from '@/shared/order'
import { onLive, startLive } from '../live'
import { iconUrl, useInstance } from '../instance'
import { TreeSkeleton, useLoading } from './skeletons'

export function Layout() {
  const instance = useInstance()
  const loaded = useTreeLoaded()
  const treeLoad = useLoading(!loaded)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'closed')
  const [search, setSearch] = useState(false)
  // Phones get an overlay drawer instead of the docked sidebar; it closes on every navigation.
  const mobile = useMediaQuery('(max-width: 767px)')
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => { setDrawer(false) }, [location.pathname])
  const hidden = mobile ? !drawer : collapsed
  const hide = () => mobile ? setDrawer(false) : setCollapsed(true)
  const show = () => mobile ? setDrawer(true) : setCollapsed(false)

  useEffect(() => { refreshTree().catch(() => {}) }, [])
  // Live updates: any change anywhere (another tab, an agent) refreshes the tree, debounced.
  useEffect(() => {
    startLive()
    let timer: ReturnType<typeof setTimeout> | null = null
    return onLive(() => { if (timer) clearTimeout(timer); timer = setTimeout(() => void refreshTree().catch(() => {}), 300) })
  }, [])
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
      {mobile && drawer && <div className="fixed inset-0 z-40 bg-black/25 motion-safe:animate-fade-in" onClick={() => setDrawer(false)} />}
      <aside className={cx('shrink-0 border-r border-line flex flex-col overflow-hidden',
        mobile
          ? cx('fixed inset-y-0 left-0 z-50 w-[82vw] max-w-80 bg-paper shadow-2xl transition-transform duration-200', !drawer && '-translate-x-full')
          : cx('bg-sunken/60 transition-[width] duration-200', collapsed ? 'w-0 border-r-0' : 'w-64'))}>
        <div className="h-12 flex items-center gap-1 px-3 shrink-0">
          <NavLink to="/" className="inline-flex items-center gap-1.5 min-w-0 font-serif text-[15px] font-semibold tracking-wide text-ink mr-auto pl-1">
            <img src={iconUrl(instance.icon)} alt="" className="size-5 rounded object-contain shrink-0" />
            <span className="truncate">{instance.name}</span>
          </NavLink>
          <IconButton title="搜索 (⌘K)" onClick={() => setSearch(true)}><Search size={15} /></IconButton>
          <IconButton title="收起侧边栏 (⌘\)" onClick={hide}><PanelLeftClose size={15} /></IconButton>
        </div>
        <nav className="flex-1 overflow-y-auto scroll-thin px-2 pb-4">
          {loaded ? <div className={treeLoad.reveal}><Tree /></div> : treeLoad.skeleton && <TreeSkeleton />}
        </nav>
        <div className="border-t border-line p-2 flex items-center gap-1 shrink-0">
          <NewTopLevel />
          <NavLink to="/files" title="文件" className={({ isActive }) => cx('ml-auto inline-flex items-center h-7 px-2 rounded text-muted hover:bg-sunken hover:text-ink', isActive && 'bg-sunken text-ink')}>
            <Images size={14} />
          </NavLink>
          <NavLink to="/trash" title="回收站" className={({ isActive }) => cx('inline-flex items-center h-7 px-2 rounded text-muted hover:bg-sunken hover:text-ink', isActive && 'bg-sunken text-ink')}>
            <Trash2 size={14} />
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => cx('inline-flex items-center gap-1.5 h-7 px-2 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink', isActive && 'bg-sunken text-ink')}>
            <Settings size={14} /> 设置
          </NavLink>
        </div>
      </aside>
      <main className="flex-1 min-w-0 overflow-y-auto scroll-thin relative">
        {hidden && (
          <IconButton className="fixed top-2.5 left-2.5 z-30 size-8 bg-surface/80 backdrop-blur" title="展开侧边栏 (⌘\)" onClick={show}>
            {mobile ? <Menu size={17} /> : <PanelLeftOpen size={15} />}
          </IconButton>
        )}
        <Outlet />
      </main>
      <PagePicker open={search} onClose={() => setSearch(false)} onPick={id => { setSearch(false); navigate(`/p/${id}`) }} placeholder="搜索标题和正文…" fullText />
    </div>
  )
}

function NewTopLevel() {
  const navigate = useNavigate()
  const [create, busy] = useOnce(async (kind: 'page' | 'collection') => {
    navigate(`/p/${createPageOptimistic(null, kind)}`)
  })
  return (
    <>
      <button disabled={busy} onClick={() => void create('page')} className="inline-flex items-center gap-1.5 h-7 px-2 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink disabled:opacity-60">{busy ? <Spinner /> : <Plus size={14} />} 新页面</button>
      <IconButton title="新集合" disabled={busy} onClick={() => void create('collection')}><FolderPlus size={14} /></IconButton>
    </>
  )
}

type Zone = 'before' | 'after' | 'inside'
interface TreeCtx {
  childMap: Map<string | null, TreeNode[]>
  byId: Map<string, TreeNode>
  open: Set<string>
  toggle: (id: string, value?: boolean) => void
  over: { id: string, zone: Zone } | null
  setOver: (o: { id: string, zone: Zone } | null) => void
  drop: (target: TreeNode, zone: Zone) => void
  zoneFor: (node: TreeNode, rect: DOMRect, clientY: number, dragged: string) => Zone | null
}
const TreeContext = createContext<TreeCtx>(null!)
const DRAG_KIND = 'tree'

function Tree() {
  const tree = useTree()
  const { childMap, byId } = useMemo(() => {
    const childMap = new Map<string | null, TreeNode[]>()
    for (const n of tree) {
      const list = childMap.get(n.parentId) ?? []
      list.push(n)
      childMap.set(n.parentId, list)
    }
    return { childMap, byId: new Map(tree.map(n => [n.id, n])) }
  }, [tree])
  const [open, setOpen] = useState(() => new Set<string>(JSON.parse(localStorage.getItem('tree-open') ?? '[]')))
  const [over, setOver] = useState<TreeCtx['over']>(null)
  const [error, setError] = useState('')
  useEffect(() => { localStorage.setItem('tree-open', JSON.stringify([...open])) }, [open])

  const toggle = (id: string, value?: boolean) => setOpen(prev => {
    const next = new Set(prev)
    if (value ?? !next.has(id)) next.add(id)
    else next.delete(id)
    return next
  })

  const drop = async (target: TreeNode, zone: Zone) => {
    setOver(null)
    const dragged = draggedId(DRAG_KIND)
    if (!dragged || dragged === target.id) return
    const to = zone === 'inside'
      ? { parentId: target.id }
      : { parentId: target.parentId, ...neighbours((childMap.get(target.parentId) ?? []).map(n => n.id), dragged, target.id, zone) }
    // Optimistic: place it now with the same key rule the server uses; its answer then corrects the key.
    const sibs = (childMap.get(to.parentId) ?? []).filter(n => n.id !== dragged)
    const keyOf = (id: string | null | undefined) => (id ? byId.get(id)?.sortKey : undefined) ?? null
    const prev = 'prevId' in to ? keyOf(to.prevId) : (sibs.at(-1)?.sortKey ?? null)
    const next = 'nextId' in to ? keyOf(to.nextId) : null
    try { setLocalPosition(dragged, to.parentId, keyBetween(prev, next, ulid())) } catch { /* keys out of order: wait for the server */ }
    if (zone === 'inside') toggle(target.id, true)
    try {
      const res = await movePage(dragged, to)
      setLocalPosition(dragged, res.parentId, res.sortKey)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '移动失败')
      void refreshTree()
    }
  }

  /** Shared by mouse drag-over and touch long-press drag. */
  const zoneFor = (node: TreeNode, rect: DOMRect, clientY: number, dragged: string): Zone | null => {
    // A page cannot land on itself or anywhere inside its own subtree.
    for (let cur: string | null = node.id; cur; cur = byId.get(cur)?.parentId ?? null) if (cur === dragged) return null
    const y = (clientY - rect.top) / rect.height
    // A collection holding another collection as a row has no meaning.
    const canNest = !(node.kind === 'collection' && byId.get(dragged)?.kind === 'collection')
    return y < 0.25 || (!canNest && y < 0.5) ? 'before' : y > 0.75 || !canNest ? 'after' : 'inside'
  }
  useEffect(() => registerTouchDrop(DRAG_KIND, {
    zone: (el, _x, y, dragged) => { const n = byId.get(el.dataset.dropId ?? ''); return n ? zoneFor(n, el.getBoundingClientRect(), y, dragged) : null },
    over: (target, zone) => setOver(target && zone ? { id: target, zone: zone as Zone } : null),
    drop: (_dragged, target, zone) => { const n = byId.get(target); if (n) void drop(n, zone as Zone) },
  }))

  const roots = childMap.get(null) ?? []
  if (!roots.length) return <div className="px-2 py-1 text-sm text-muted">还没有页面</div>
  return (
    <TreeContext.Provider value={{ childMap, byId, open, toggle, over, setOver, drop, zoneFor }}>
      {error && <div className="mx-1 mb-1 rounded bg-danger/10 px-2 py-1 text-xs text-danger">{error}</div>}
      <ul onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}>
        {roots.map(n => <TreeItem key={n.id} node={n} depth={0} />)}
      </ul>
    </TreeContext.Provider>
  )
}

function TreeItem({ node, depth }: { node: TreeNode, depth: number }) {
  const { childMap, open: openSet, toggle, over, setOver, drop, zoneFor } = useContext(TreeContext)
  const { id: activeId } = useParams()
  const kids = childMap.get(node.id) ?? []
  const open = openSet.has(node.id)
  const navigate = useNavigate()
  const rowRef = useRef<HTMLDivElement>(null)
  // HTML5 drag needs a mouse; on touch a long press would start a drag instead of scrolling.
  const coarse = useMediaQuery('(pointer: coarse)')
  const active = activeId === node.id
  // Collection members are reached through the collection's views; listing hundreds of rows here is noise.
  const showKids = node.kind !== 'collection'
  const hasKids = showKids && kids.length > 0
  const zone = over?.id === node.id ? over.zone : null

  const [addChild, adding] = useOnce(async () => {
    const id = createPageOptimistic(node.id, 'page')
    toggle(node.id, true)
    navigate(`/p/${id}`)
  })

  const onDragOver = (e: React.DragEvent) => {
    const dragged = draggedId(DRAG_KIND)
    if (!dragged) return
    const z = zoneFor(node, e.currentTarget.getBoundingClientRect(), e.clientY, dragged)
    if (!z) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (over?.id !== node.id || over.zone !== z) setOver({ id: node.id, zone: z })
  }
  const touch = coarse ? touchDragProps(DRAG_KIND, node.id) : null

  return (
    <li>
      <div
        ref={rowRef}
        draggable={!coarse}
        data-drop-kind={DRAG_KIND}
        data-drop-id={node.id}
        onTouchStart={touch?.onTouchStart}
        onContextMenu={touch?.onContextMenu}
        onDragStart={e => startDrag(e, DRAG_KIND, node.id, rowRef.current)}
        onDragEnd={() => { endDrag(); setOver(null) }}
        onDragOver={onDragOver}
        onDrop={e => { e.preventDefault(); if (zone) void drop(node, zone) }}
        className={cx('group relative flex items-center h-7 pointer-coarse:h-9 pointer-coarse:select-none rounded-md pr-1 cursor-pointer text-[13.5px]',
          active ? 'bg-accent-soft text-ink' : 'text-ink-soft hover:bg-sunken',
          zone === 'inside' && 'ring-1 ring-accent bg-accent-soft/60')}
        style={{ paddingLeft: 4 + depth * 14, ...touch?.style }}
        onClick={() => navigate(`/p/${node.id}`)}
      >
        {(zone === 'before' || zone === 'after') && (
          <div className={cx('pointer-events-none absolute right-1 h-0.5 rounded bg-accent', zone === 'before' ? '-top-px' : '-bottom-px')} style={{ left: 4 + depth * 14 }} />
        )}
        <button
          className={cx('size-5 inline-flex items-center justify-center rounded text-muted hover:bg-line/60', !hasKids && 'invisible')}
          onClick={e => { e.stopPropagation(); toggle(node.id) }}
        >
          <ChevronRight size={13} className={cx('transition-transform', open && 'rotate-90')} />
        </button>
        {node.icon ? <PageIcon icon={node.icon} size={15} className="mr-1.5" /> : node.kind === 'collection' ? <Table2 size={14} className="shrink-0 text-muted mr-1.5" /> : <FileText size={14} className="shrink-0 text-muted mr-1.5" />}
        <span className={cx('truncate flex-1', !node.title && 'text-muted')}>{node.title || '未命名'}</span>
        {node.kind === 'collection' && kids.length > 0 && <span className="text-[11px] text-muted mr-1 group-hover:hidden pointer-coarse:hidden">{kids.length}</span>}
        {showKids && <IconButton className="opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 size-5" title="新建子页面" disabled={adding} onClick={e => { e.stopPropagation(); void addChild() }}>{adding ? <Spinner /> : <Plus size={13} />}</IconButton>}
      </div>
      {hasKids && open && <ul>{kids.map(k => <TreeItem key={k.id} node={k} depth={depth + 1} />)}</ul>}
    </li>
  )
}
