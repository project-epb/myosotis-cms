import { inSafeMode, leaveSafeMode } from '@/shared/safe-mode'
import { useInstance } from '../instance'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router'
import { WorkspaceStyle } from './UserStyles'
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Paintbrush, Plus, Presentation, Puzzle, Settings, Search, PanelLeftClose, PanelLeftOpen, Menu, MoreHorizontal, Images, History, Table2, Workflow } from 'lucide-react'
import type { TreeNode } from '../api'
import { boot } from '../boot'
import { CHILD_PAGE, MEMBER_PAGE, applyLive, chainOf, childrenOf, loadChain, loadMore, loadTree, moveHere, nodeOf, refreshTree, setLocalPosition, useChildren, useCurrentWorkspace, useTreeLoaded, useTreeVersion } from '../store'
import { createPageOptimistic, newPage } from '../newPages'
import { isUnsent } from '../newPageRules'
import { setWorkspaceFont, usePrefs } from '../prefs'
import { draggedId, endDrag, neighbours, registerTouchDrop, startDrag, touchDragProps } from './dnd'
import { IconButton, Popover, Spinner, cx, useMediaQuery, useOnce } from './primitives'
import { askPlace, LocalPages, NewPageDialogs, PageMark } from './NewPages'
import { PagePicker } from './PagePicker'
import { PagePreview } from './PagePreview'
import { PeekPanel } from './PeekPanel'
import { usePageScroll } from './pageScroll'
import { useAppTab } from './browserTab'
import { PEEK_QUERY, usePeekId } from './peek'
import { installHoverPrefetch } from '../pageCache'
import { NodeIcon, ModelSuffix } from './doc/PageMedia'
import { PageMenu } from './doc/PageMenu'
import { ulid } from 'ulid'
import { childrenLabel } from '@/shared/model'
import { keyBetween } from '@/shared/order'
import { onLive, startLive } from '../live'
import { fillFiles } from '../faces'
import { ReadOnlyBanner } from './ReadOnlyNotice'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { TreeSkeleton, useLoading } from './skeletons'
import { ABOUT_PATH, SettingsNav, lastAppPath, rememberAppPath } from './settings/nav'

// Docked sidebar width in px. It depends on the screen, so it lives in this browser only.
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 480
const SIDEBAR_DEFAULT = 256
// Releasing a resize this far below the minimum collapses the sidebar instead.
const COLLAPSE_SLACK = 40
const clampWidth = (w: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w))
/** Phones: the sidebar becomes an overlay drawer. */
export const MOBILE_QUERY = '(max-width: 767px)'

const SearchContext = createContext<() => void>(() => {})
/** Opens the search palette (the one ⌘K opens). */
export const useOpenSearch = () => useContext(SearchContext)

export function Layout() {
  const loaded = useTreeLoaded()
  const treeLoad = useLoading(!loaded)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'closed')
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem('sidebar-width')) || SIDEBAR_DEFAULT))
  const [resizing, setResizing] = useState(false)
  // Collapsed on desktop: hovering the window's left edge slides the sidebar out over the page.
  const [peek, setPeek] = useState(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [search, setSearch] = useState(false)
  // Phones get an overlay drawer instead of the docked sidebar; it closes on every navigation.
  const mobile = useMediaQuery(MOBILE_QUERY)
  const [drawer, setDrawer] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  usePageScroll()
  useAppTab()
  useEffect(() => { setDrawer(false) }, [location.pathname])
  // In the settings the sidebar is the settings nav; its back button returns to where the reader came from.
  // /trash is the trash tab's old address and redirects there; it must not become the way back.
  const inSettings = location.pathname === '/settings' || location.pathname.startsWith('/settings/') || location.pathname === '/trash'
  useEffect(() => { if (!inSettings) rememberAppPath(location.pathname + location.search) }, [inSettings, location.pathname, location.search])
  // A side-by-side peek leaves too little room for the docked sidebar: it folds away while the peek is open.
  // Showing or hiding it meanwhile lasts only until the peek closes and never touches the saved preference.
  const peekId = usePeekId()
  const { peekMode } = usePrefs()
  const peekWide = useMediaQuery(PEEK_QUERY)
  const sideBySide = !mobile && !!peekId && peekWide && peekMode === 'side'
  const [shownBesidePeek, setShownBesidePeek] = useState(false)
  useEffect(() => { if (!sideBySide) setShownBesidePeek(false) }, [sideBySide])
  const folded = sideBySide ? !shownBesidePeek : collapsed
  const hidden = mobile ? !drawer : folded
  const hide = () => mobile ? setDrawer(false) : sideBySide ? setShownBesidePeek(false) : setCollapsed(true)
  const show = () => mobile ? setDrawer(true) : sideBySide ? setShownBesidePeek(true) : setCollapsed(false)

  // The tree waits for the preferences before settling which rows start expanded (see Tree).
  const [prefsReady, setPrefsReady] = useState(false)
  useEffect(() => { boot().catch(() => {}).finally(() => setPrefsReady(true)) }, [])
  useEffect(() => { void boot().then(fillFiles, () => {}) }, [])
  useEffect(() => installHoverPrefetch(), [])
  // Offline is too late to ask for the code of a new canvas, or of exporting a page only this browser has.
  useEffect(() => {
    const timer = setTimeout(() => { void import('./canvas/CanvasPage').catch(() => {}); void import('../export').catch(() => {}) }, 3_000)
    return () => clearTimeout(timer)
  }, [])
  const wsFont = useCurrentWorkspace()?.font
  useEffect(() => { if (wsFont) setWorkspaceFont(wsFont) }, [wsFont])
  useEffect(() => { localStorage.setItem('sidebar-width', String(width)) }, [width])
  useEffect(() => { if (!folded || mobile) setPeek(false) }, [folded, mobile])
  // Live updates: another tab, an agent, our own changes.
  useEffect(() => {
    startLive()
    return onLive(applyLive)
  }, [])
  useEffect(() => { localStorage.setItem('sidebar', collapsed ? 'closed' : 'open') }, [collapsed])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true) }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); toggle.current() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const toggle = useRef(() => {})
  const openSearch = useRef(() => setSearch(true))
  toggle.current = () => folded ? show() : hide()

  const startResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const x0 = e.clientX, w0 = width
    let collapse = false
    setResizing(true)
    const move = (ev: PointerEvent) => {
      const raw = w0 + ev.clientX - x0
      collapse = raw < SIDEBAR_MIN - COLLAPSE_SLACK
      setWidth(clampWidth(raw))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      setResizing(false)
      if (collapse) { setWidth(w0); hide() }
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const peekIn = () => { clearTimeout(peekTimer.current); setPeek(true) }
  const peekOut = (e: React.MouseEvent) => {
    // Pushing the pointer against the screen edge can leave a windowed browser on the left; that is not leaving the panel.
    if (e.clientX <= 0) return
    clearTimeout(peekTimer.current)
    peekTimer.current = setTimeout(() => setPeek(false), 300)
  }
  const peeking = !mobile && folded && peek

  return (
    <SearchContext.Provider value={openSearch.current}>
    <SafeModeBanner />
    <ReadOnlyBanner />
    <WorkspaceStyle />
    {/* The window scrolls the page, not an inner box: browsers restore it and iOS returns to the top on a status bar tap. */}
    {/* --nav-width is the room the docked sidebar takes from the page: 0 while it is folded or floats over it (see PeekPanel). */}
    <div className="flex min-h-[calc(100%-var(--myo-top,0px))]" style={{ '--nav-width': `${mobile || folded ? 0 : width}px` } as React.CSSProperties}>
      {!mobile && folded && !peek && <div className="fixed inset-y-0 left-0 w-3 z-40" onMouseEnter={peekIn} />}
      {mobile && drawer && <div className="fixed inset-0 z-40 bg-black/25 touch-none motion-safe:animate-fade-in" onClick={() => setDrawer(false)} />}
      {/* Desktop: the aside is always fixed and only slides (transform), both ways. This spacer is what the page
          flows around; it alone animates width, so the page moves on dock/undock and never on an edge peek. */}
      {!mobile && <div className={cx('shrink-0', !resizing && 'transition-[width] duration-200 ease-out')} style={{ width: folded ? 0 : width }} />}
      <aside
        inert={!mobile && folded && !peek}
        onMouseEnter={peeking ? peekIn : undefined}
        onMouseLeave={peeking ? peekOut : undefined}
        style={mobile ? undefined : { width }}
        className={cx('fixed left-0 border-r border-line flex flex-col overflow-hidden',
          mobile
            ? cx('inset-y-0 z-50 w-[82vw] max-w-80 bg-paper shadow-2xl transition-transform duration-200', !drawer && '-translate-x-full')
            : cx('transition-[translate,top,bottom,border-radius,box-shadow,background-color] duration-200 ease-out',
              folded
                ? cx('top-[calc(0.25rem+var(--myo-top,0px))] bottom-1 z-50 rounded-r-lg border-y bg-paper', peek ? 'shadow-2xl' : '-translate-x-[calc(100%+1px)]')
                : 'top-(--myo-top,0px) bottom-0 z-40 bg-sunken/60'))}>
        {/* Folded, the button below stays where it is and lies over this row's left end; the height lines the two up. */}
        <div className={cx('flex items-center gap-1 pr-3 shrink-0', !mobile && folded ? 'h-[38px] pl-11' : 'h-12 pl-3')}>
          <WorkspaceSwitcher />
          <IconButton title="搜索 (⌘K)" onClick={() => setSearch(true)}><Search size={15} /></IconButton>
          {(mobile || !folded) && <IconButton title="收起侧边栏 (⌘\)" onClick={hide}><PanelLeftClose size={15} /></IconButton>}
        </div>
        <nav className="group/tree flex-1 overflow-y-auto overscroll-contain scroll-thin px-2 pb-4 flex flex-col">
          {inSettings ? <SettingsNav /> : (
            <>
              <LocalPages />
              <Places />
              {loaded ? <div className={cx('grow shrink-0 flex flex-col', treeLoad.reveal)}><Tree prefsReady={prefsReady} /></div> : treeLoad.skeleton && <TreeSkeleton />}
            </>
          )}
        </nav>
        {inSettings && (
          <Link to={ABOUT_PATH} className="px-4 pb-2 text-[11px] text-muted hover:text-ink shrink-0">Powered by Myosotis</Link>
        )}
        {inSettings ? (
          <div className="border-t border-line p-2 shrink-0">
            {/* The whole row is the target: a bare text link is hard to hit with a finger. */}
            <Link to={lastAppPath()} className="flex w-full items-center gap-1.5 h-9 px-2 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink">
              <ArrowLeft size={14} /> 返回工作区
            </Link>
          </div>
        ) : (
        <div className="border-t border-line p-2 flex items-center gap-1 shrink-0">
          <NewTopLevel />
          <NavLink to="/settings" title="设置" aria-label="设置" className={({ isActive }) => cx('ml-auto inline-flex items-center justify-center size-7 pointer-coarse:size-9 rounded text-muted hover:bg-sunken hover:text-ink', isActive && 'bg-sunken text-ink')}>
            <Settings size={15} />
          </NavLink>
        </div>
        )}
        {!mobile && !folded && (
          <div onPointerDown={startResize} title="拖动调整宽度"
            className={cx('absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-accent/30', resizing && 'bg-accent/40')} />
        )}
      </aside>
      {hidden && (
        // Hovering the button slides the sidebar out under it, as the window's edge does; a click docks it. The same
        // element serves both states, so it never moves from under the pointer.
        <IconButton title={peeking ? '固定侧边栏 (⌘\\)' : '展开侧边栏 (⌘\\)'} onClick={show}
          onMouseEnter={mobile ? undefined : peekIn} onMouseLeave={mobile ? undefined : peekOut}
          className={cx('fixed top-[calc(0.5rem+var(--myo-top,0px))] left-2.5 size-8', mobile ? 'z-30' : 'z-50', !peeking && 'bg-surface/80 backdrop-blur')}>
          {mobile ? <Menu size={17} /> : <PanelLeftOpen size={15} />}
        </IconButton>
      )}
      {/* --nav-room is where a page's top bar starts: past the button while that is there. */}
      <main className="flex-1 min-w-0 overflow-x-clip relative" style={{ '--nav-room': mobile || folded ? '3rem' : '1rem' } as React.CSSProperties}>
        <Outlet />
      </main>
      <PeekPanel />
      <PagePreview />
      <NewPageDialogs />
      <PagePicker open={search} onClose={() => setSearch(false)} onPick={id => { setSearch(false); navigate(`/p/${id}`) }} placeholder="搜索标题和正文…" fullText
        scope={/^\/p\/[0-9A-Z]{26}$/.test(location.pathname) ? location.pathname.slice(3) : undefined} />
    </div>
    </SearchContext.Provider>
  )
}

const PLACES = [
  { to: '/recent', label: '最近更改', icon: History },
  { to: '/files', label: '文件', icon: Images },
]

/** The workspace's screens other than its pages. A new one goes here, not in the footer: that is for creating and settings. */
function Places() {
  return (
    <ul className="shrink-0 mb-2 pb-2 border-b border-line">
      {PLACES.map(p => (
        <li key={p.to}>
          <NavLink to={p.to} className={({ isActive }) => cx('flex items-center gap-2 h-7 pointer-coarse:h-9 px-2 rounded-md text-[13.5px]',
            isActive ? 'bg-accent-soft text-ink' : 'text-ink-soft hover:bg-sunken')}>
            <p.icon size={14} className="text-muted shrink-0" /> {p.label}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

type NewKind = 'page' | 'collection' | 'canvas' | 'slides' | 'component' | 'style'

/** Creates a top-level page, collection, React component or style page in the current workspace and opens it. */
export function useNewTopLevel() {
  const navigate = useNavigate()
  return useOnce(async (kind: NewKind) => {
    navigate(`/p/${createPageOptimistic(null, kind === 'collection' ? 'collection' : 'page', '', kind === 'component' ? 'tsx' : kind === 'style' ? 'css' : kind === 'canvas' || kind === 'slides' ? kind : undefined)}`)
  })
}

const NEW_KINDS = [
  { kind: 'page', label: '页面', hint: '用 Markdown 写作', icon: FileText },
  { kind: 'collection', label: '集合', hint: '带属性和视图的一组页面', icon: Table2 },
  { kind: 'canvas', label: '白板', hint: '摆开便签、页面和图片，连上线', icon: Workflow },
  { kind: 'slides', label: '幻灯片', hint: '用 Markdown 写，可以直接放映', icon: Presentation },
  { kind: 'component', label: 'React 组件', hint: '用 TSX 写，可嵌入页面', icon: Puzzle },
  { kind: 'style', label: '样式', hint: '用 CSS 写，给页面和模板引入', icon: Paintbrush },
] as const

function NewTopLevel() {
  const [create, busy] = useNewTopLevel()
  const [open, setOpen] = useState(false)
  const { code, css } = useInstance()
  // Where TSX or style pages are off they would do nothing, so they are not offered.
  const kinds = NEW_KINDS.filter(k => k.kind === 'component' ? code.mode !== 'off' : k.kind !== 'style' || css)
  const part = 'inline-flex items-center h-7 pointer-coarse:h-9 text-[13px] text-muted hover:bg-sunken hover:text-ink disabled:opacity-60'
  return (
    <div className="flex items-center">
      <button disabled={busy} onClick={() => void create('page')} className={cx(part, 'gap-1.5 pl-2 pr-1.5 rounded-l')}>{busy ? <Spinner /> : <Plus size={14} />} 新页面</button>
      <button disabled={busy} onClick={() => setOpen(true)} title="新建其他类型" aria-label="新建其他类型" aria-haspopup="menu" aria-expanded={open}
        className={cx(part, 'justify-center w-6 pointer-coarse:w-9 rounded-r', open && 'bg-sunken text-ink')}><ChevronDown size={13} /></button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-60">
        {kinds.map(k => (
          <button key={k.kind} onClick={() => { setOpen(false); void create(k.kind) }} className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded text-left hover:bg-sunken">
            <k.icon size={15} className="text-muted shrink-0" />
            <span className="min-w-0">
              <span className="block text-sm">{k.label}</span>
              <span className="block text-[11px] text-muted">{k.hint}</span>
            </span>
          </button>
        ))}
      </Popover>
    </div>
  )
}

type Zone = 'before' | 'after' | 'inside'
interface TreeCtx {
  open: Set<string>
  toggle: (id: string, value?: boolean) => void
  over: { id: string, zone: Zone } | null
  setOver: (o: { id: string, zone: Zone } | null) => void
  drop: (target: TreeNode, zone: Zone) => void
  zoneFor: (node: TreeNode, rect: DOMRect, clientY: number, dragged: string) => Zone | null
  openMenu: (node: TreeNode, x: number, y: number) => void
  /** The row whose menu is open. */
  menuFor: string | null
  /** The open page's ancestors, root first, then itself. */
  path: string[]
}
const TreeContext = createContext<TreeCtx>(null!)
const DRAG_KIND = 'tree'
/** The empty space below the tree: a page dropped there becomes the last top-level page. */
const END_ZONE = '__end'
const OPEN_KEY = 'tree-open'
const savedOpen = (): string[] => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') } catch { return [] } }
/**
 * Whether this page load has settled which rows start expanded. Until then the tree shows none expanded and
 * saves nothing. Module state: the tree unmounts in the settings and must not settle again on its way back.
 */
let openSettled = false
/**
 * The rows following a page expands, of its ancestors: down to the first collection, whose members would bury the
 * rest of the tree. A collection the reader expanded is followed into.
 */
const followed = (chain: string[], open?: Set<string>) => {
  const end = chain.findIndex(id => nodeOf(id)?.kind === 'collection' && !open?.has(id))
  return end < 0 ? chain : chain.slice(0, end)
}
/** The server places a page between others it has. */
const siblingIds = (parentId: string | null) => (childrenOf(parentId)?.ids ?? []).filter(id => !isUnsent(newPage(id)))

function Tree({ prefsReady }: { prefsReady: boolean }) {
  const version = useTreeVersion()
  const rootList = childrenOf(null)
  const roots = rootList?.nodes ?? []
  const [open, setOpen] = useState(() => new Set<string>(openSettled ? savedOpen() : []))
  const [over, setOver] = useState<TreeCtx['over']>(null)
  const [error, setError] = useState('')
  useEffect(() => { if (openSettled) localStorage.setItem(OPEN_KEY, JSON.stringify([...open])) }, [open])
  const { id: activeId } = useParams()
  const { treeFollow } = usePrefs()
  const nav = useRef<HTMLUListElement>(null)
  // Follow the open page: expand its ancestors (from its payload; see followed), load their lists in one request,
  // then bring the deepest listed row into view. A member of a collapsed collection, or past the first page of an
  // expanded one, has no row; its collection is that row then. Runs on navigation only and only ever expands: collapsing while the reader browses would
  // take away the row they are looking for.
  // A page load starts over instead, else the saved set only grows: just the open page's ancestors (and a
  // top-level page itself, to show what is under it), nothing on a route without a page. The ancestors arrive
  // with the page's payload, so that is decided on the first page whose chain is known, not on the first render.
  // With following off, the saved set stays as it was.
  const chain = activeId ? chainOf(activeId) : undefined
  const chainKey = chain?.join(',')
  const pendingScroll = useRef<string | null>(null)
  useEffect(() => {
    if (!prefsReady) return
    if (!openSettled) {
      if (!treeFollow) {
        openSettled = true
        const saved = savedOpen()
        setOpen(new Set(saved))
        void loadTree(saved).catch(() => {})
        return
      }
      if (activeId && !chain) return
      openSettled = true
      if (!activeId || !chain) { setOpen(new Set()); return }
      const start = followed(chain.length ? chain : [activeId])
      setOpen(new Set(start))
      void loadChain(start).catch(() => {})
      pendingScroll.current = activeId
      return
    }
    if (!treeFollow || !activeId || !chain) return
    const rows = followed(chain, open)
    setOpen(prev => rows.every(id => prev.has(id)) ? prev : new Set([...prev, ...rows]))
    void loadChain(rows).catch(() => {})
    pendingScroll.current = activeId
  }, [activeId, chainKey, treeFollow, prefsReady])
  useEffect(() => {
    const id = pendingScroll.current
    if (!id || id !== activeId || !chain) return
    const frame = requestAnimationFrame(() => {
      const row = (x: string) => nav.current?.querySelector(`[data-drop-id="${x}"]`)
      const own = row(id)
      if (own) { own.scrollIntoView({ block: 'nearest' }); pendingScroll.current = null; return }
      if (!followed(chain, open).every(a => childrenOf(a))) return
      for (const a of [...chain].reverse()) { const r = row(a); if (r) { r.scrollIntoView({ block: 'nearest' }); break } }
      pendingScroll.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [version, chainKey, activeId, open])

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
    // It goes last wherever it is put, until it is sent.
    if (isUnsent(newPage(dragged))) { askPlace(dragged, zone === 'inside' ? target.id : target.parentId); return }
    const to = zone === 'inside'
      ? { parentId: target.id }
      : { parentId: target.parentId, ...(isUnsent(newPage(target.id)) ? {} : neighbours(siblingIds(target.parentId), dragged, target.id, zone)) }
    // Optimistic: place it now with the same key rule the server uses; its answer or its message then corrects the key.
    const sibs = siblingIds(to.parentId).filter(id => id !== dragged)
    const keyOf = (id: string | null | undefined) => (id ? nodeOf(id)?.sortKey : undefined) ?? null
    const prev = 'prevId' in to ? keyOf(to.prevId) : keyOf(sibs.at(-1))
    const next = 'nextId' in to ? keyOf(to.nextId) : null
    try { setLocalPosition(dragged, to.parentId, keyBetween(prev, next, ulid())) } catch { /* keys out of order: wait for the server */ }
    if (zone === 'inside') toggle(target.id, true)
    try {
      await moveHere(dragged, to)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '移动失败')
      // The neighbours were probably not where this tab has them.
      void refreshTree()
    }
  }

  /** Shared by mouse drag-over and touch long-press drag. */
  const zoneFor = (node: TreeNode, rect: DOMRect, clientY: number, dragged: string): Zone | null => {
    // A page cannot land on itself or anywhere inside its own subtree.
    for (let cur: string | null = node.id; cur; cur = nodeOf(cur)?.parentId ?? null) if (cur === dragged) return null
    const y = (clientY - rect.top) / rect.height
    // The server cannot put a page under one it does not have.
    const moves = isUnsent(newPage(dragged)), under = (id: string | null) => moves || !isUnsent(newPage(id ?? ''))
    if (!under(node.parentId)) return null
    // A collection holding another collection as a row has no meaning.
    const canNest = under(node.id) && !(node.kind === 'collection' && nodeOf(dragged)?.kind === 'collection')
    return y < 0.25 || (!canNest && y < 0.5) ? 'before' : y > 0.75 || !canNest ? 'after' : 'inside'
  }
  // Below an expanded last page every row is one of its descendants, so reaching the top level by aiming
  // between rows is near impossible; the space under the tree is the target for that instead.
  const dropAtEnd = () => { const last = roots.at(-1); if (last) void drop(last, 'after') }
  useEffect(() => registerTouchDrop(DRAG_KIND, {
    zone: (el, _x, y, dragged) => {
      if (el.dataset.dropId === END_ZONE) return 'after'
      const n = nodeOf(el.dataset.dropId ?? ''); return n ? zoneFor(n, el.getBoundingClientRect(), y, dragged) : null
    },
    over: (target, zone) => setOver(target && zone ? { id: target, zone: zone as Zone } : null),
    drop: (_dragged, target, zone) => { if (target === END_ZONE) { dropAtEnd(); return } const n = nodeOf(target); if (n) void drop(n, zone as Zone) },
  }))

  // One menu for the whole tree, at the pointer or under the row's ⋯. The page stays set after it closes, for the menu's dialogs.
  const [menu, setMenu] = useState<{ node: TreeNode, x: number, y: number, open: boolean } | null>(null)
  const openMenu = (node: TreeNode, x: number, y: number) => setMenu({ node, x, y, open: true })

  if (!roots.length) return <div className="px-2 py-1 text-sm text-muted">还没有页面</div>
  return (
    <TreeContext.Provider value={{ open, toggle, over, setOver, drop, zoneFor, openMenu, menuFor: menu?.open ? menu.node.id : null, path: activeId ? [...chain ?? [], activeId] : [] }}>
      {/* In the body: the folded sidebar slides in with a transform, which fixed places would be measured from. */}
      {menu && createPortal(<div className="fixed size-0" style={{ left: menu.x, top: menu.y }}><PageMenu key={menu.node.id} ways page={menu.node} open={menu.open} onClose={() => setMenu({ ...menu, open: false })} /></div>, document.body)}
      {error && <div className="mx-1 mb-1 rounded bg-danger/10 px-2 py-1 text-xs text-danger">{error}</div>}
      <ul ref={nav} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}>
        {roots.map(n => <TreeItem key={n.id} node={n} depth={0} />)}
        {rootList?.next && (
          <li>
            <button onClick={() => void loadMore(null)} className="w-full flex items-center h-7 rounded-md pr-1 text-[12.5px] text-muted hover:bg-sunken hover:text-ink" style={{ paddingLeft: 24 }}>显示更多</button>
          </li>
        )}
      </ul>
      <div data-drop-kind={DRAG_KIND} data-drop-id={END_ZONE} className="relative flex-1 min-h-12"
        onDragOver={e => { if (!draggedId(DRAG_KIND)) return; e.preventDefault(); if (over?.id !== END_ZONE) setOver({ id: END_ZONE, zone: 'after' }) }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }}
        onDrop={e => { e.preventDefault(); setOver(null); dropAtEnd() }}>
        {over?.id === END_ZONE && <div className="pointer-events-none absolute top-0 left-1 right-1 h-0.5 rounded bg-accent" />}
      </div>
    </TreeContext.Provider>
  )
}

/** Not `hidden`, which would keep the keyboard from reaching it. */
const ROW_ACTION = 'shrink-0 h-5! w-0! overflow-hidden opacity-0 group-hover:w-5! group-hover:opacity-100 group-has-focus-visible:w-5! group-has-focus-visible:opacity-100 group-focus-visible:w-5! group-focus-visible:opacity-100 pointer-coarse:w-5! pointer-coarse:opacity-100'

function TreeItem({ node, depth }: { node: TreeNode, depth: number }) {
  const { open: openSet, toggle, over, setOver, drop, zoneFor, openMenu, menuFor, path } = useContext(TreeContext)
  const { id: activeId } = useParams()
  const open = openSet.has(node.id)
  // Children load when the row is expanded; a collection lists its first members and links to the rest.
  const list = useChildren(node.id, { enabled: open && node.children > 0, limit: node.kind === 'collection' ? MEMBER_PAGE : CHILD_PAGE })
  const kids = list?.nodes ?? []
  const navigate = useNavigate()
  const rowRef = useRef<HTMLAnchorElement>(null)
  // HTML5 drag needs a mouse; on touch a long press would start a drag instead of scrolling.
  const coarse = useMediaQuery('(pointer: coarse)')
  const active = activeId === node.id
  // The open page is somewhere below and its branch is not shown: this row stands for it.
  const below = path[path.indexOf(node.id) + 1]
  const holdsActive = !active && path.includes(node.id) && (!open || (!!list && !kids.some(k => k.id === below)))
  // New children come from the sidebar for pages only; a collection's members are added in its views.
  const showKids = node.kind !== 'collection'
  const hasKids = node.children > 0 || kids.length > 0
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
      {/* A real link, so middle-click and ⌘-click open the page in a new tab. */}
      <Link
        to={`/p/${node.id}`}
        ref={rowRef}
        draggable={!coarse}
        data-drop-kind={DRAG_KIND}
        data-drop-id={node.id}
        onTouchStart={touch?.onTouchStart}
        // On touch a long press drags the row; its ⋯ opens the menu there.
        onContextMenu={touch?.onContextMenu ?? (e => { e.preventDefault(); openMenu(node, e.clientX, e.clientY) })}
        onDragStart={e => startDrag(e, DRAG_KIND, node.id, rowRef.current)}
        onDragEnd={() => { endDrag(); setOver(null) }}
        onDragOver={onDragOver}
        onDrop={e => { e.preventDefault(); if (zone) void drop(node, zone) }}
        className={cx('group relative flex items-center h-7 pointer-coarse:h-9 pointer-coarse:select-none rounded-md pr-1 cursor-pointer text-[13.5px]',
          active ? 'z-[2] bg-accent-soft text-ink' : holdsActive ? 'z-[2] bg-accent-soft/50 text-ink hover:bg-accent-soft/80' : menuFor === node.id ? 'bg-sunken text-ink-soft' : 'text-ink-soft hover:bg-sunken',
          zone === 'inside' && 'ring-1 ring-accent bg-accent-soft/60')}
        style={{ paddingLeft: 4 + depth * 14, ...touch?.style }}
      >
        {(zone === 'before' || zone === 'after') && (
          <div className={cx('pointer-events-none absolute right-1 h-0.5 rounded bg-accent', zone === 'before' ? '-top-px' : '-bottom-px')} style={{ left: 4 + depth * 14 }} />
        )}
        {hasKids
          ? (
            <button
              className="size-5 inline-flex items-center justify-center rounded text-muted hover:bg-line/60"
              onClick={e => { e.preventDefault(); e.stopPropagation(); toggle(node.id) }}
            >
              <ChevronRight size={13} className={cx('transition-transform', open && 'rotate-90')} />
            </button>
          )
          // A leaf marks the chevron's column too, so its level lines up with its siblings' chevrons.
          : <span className="size-5 inline-flex items-center justify-center shrink-0"><span className="size-1 rounded-full bg-line-strong" /></span>}
        <NodeIcon node={node} className="mr-1.5" />
        <span className="flex-1 min-w-0 flex items-center"><span className={cx('truncate', !node.title && 'text-muted')}>{node.title || '未命名'}</span><ModelSuffix node={node} /><PageMark id={node.id} className="ml-1.5" /></span>
        {node.kind === 'collection' && node.children > 0 && <span className={cx('text-[11px] text-muted mx-1 group-hover:hidden group-has-focus-visible:hidden group-focus-visible:hidden pointer-coarse:hidden', menuFor === node.id && 'hidden')}>{childrenLabel(node.children)}</span>}
        {/* The ⋯ every row has comes last, so that it lines up; the + only some have is before it. They take no room from the title until they show. */}
        {showKids && <IconButton className={ROW_ACTION} title="新建子页面" aria-label="新建子页面" disabled={adding} onClick={e => { e.preventDefault(); e.stopPropagation(); void addChild() }}>{adding ? <Spinner /> : <Plus size={13} />}</IconButton>}
        <IconButton className={cx(ROW_ACTION, menuFor === node.id && 'w-5! opacity-100!')} title="更多操作" aria-label="更多操作" onClick={e => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenu(node, r.left, r.bottom) }}><MoreHorizontal size={13} /></IconButton>
      </Link>
      {hasKids && open && list && (
        // Indent guide: a line down from this row's chevron through its last child, so a leaf's level reads at a
        // glance (a page without children has no chevron of its own to line up with). It lies above the rows, so
        // hovering does not chop it up; only the active row sits above it. Shown only while the pointer is over the
        // tree (or a row has keyboard focus): always-on lines make a busy sidebar.
        <ul className="relative before:content-[''] before:pointer-events-none before:absolute before:z-[1] before:inset-y-0 before:left-(--guide) before:w-px before:bg-line before:opacity-0 before:transition-opacity before:duration-150 group-hover/tree:before:opacity-100 group-has-[:focus-visible]/tree:before:opacity-100"
          style={{ '--guide': `${4 + depth * 14 + 10}px` } as React.CSSProperties}>
          {kids.map(k => <TreeItem key={k.id} node={k} depth={depth + 1} />)}
          {list?.next && (
            <li>
              {node.kind === 'collection'
                ? <Link to={`/p/${node.id}`} className="flex items-center h-7 rounded-md pr-1 text-[12.5px] text-muted hover:bg-sunken hover:text-ink" style={{ paddingLeft: 4 + (depth + 1) * 14 + 20 }}>
                  查看全部 {childrenLabel(node.children)} 项
                </Link>
                : <button onClick={() => void loadMore(node.id)} className="w-full flex items-center h-7 rounded-md pr-1 text-[12.5px] text-muted hover:bg-sunken hover:text-ink" style={{ paddingLeft: 4 + (depth + 1) * 14 + 20 }}>
                  显示更多
                </button>}
            </li>
          )}
        </ul>
      )}
    </li>
  )
}

/** Shown while safe mode is on (shared/safe-mode.ts). Part of the admin itself, so no user code can hide it. */
function SafeModeBanner() {
  const { code } = useInstance()
  const [local, setLocal] = useState(inSafeMode)
  if (!local && !code.safe) return null
  return (
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[80] flex items-center gap-3 rounded-full bg-[#7a4a12] text-white text-[13px] px-4 py-1.5 shadow-lg">
      <span>{code.safe ? '实例处于安全模式（SAFE_MODE）：不运行任何用户代码' : '安全模式：不运行任何用户代码'}</span>
      {local && !code.safe && <button className="underline" onClick={() => { leaveSafeMode(); setLocal(false); location.reload() }}>退出</button>}
    </div>
  )
}
