import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ConnectionMode, Position, ReactFlow, SelectionMode, useKeyPress, useReactFlow, useViewportStore, type Connection, type EdgeChangeset, type FinalConnectionState, type NodeChangeset } from '@xyflow/react'
import { CANVAS_GRID, canvasBody, type CanvasEdge, type CanvasLook, type CanvasNode, type CanvasSide } from '@/shared/canvas'
import { lineShape, routes, type Box, type Point } from '@/shared/canvas-lines'
import { fileRef } from '@/shared/file-ref'
import { fileUrl } from '@/shared/model'
import { newId, uploadFile } from '../../api'
import { readCard } from '../../pageCards'
import { ViewPicker } from '../collection/ViewPicker'
import { FilePicker } from '../FileBrowser'
import { PagePicker } from '../PagePicker'
import { SyntaxHelp } from '../doc/SyntaxHelp'
import { useFullscreen } from '../Enlarged'
import { ViewBar } from '../flow/ViewBar'
import { useWheel } from '../flow/wheel'
import { usePageLink } from '../peek'
import { cx, useMediaQuery } from '../primitives'
import { BoardContext, type BoardApi } from './boardApi'
import { Card, type CardNode } from './Cards'
import type { useCanvasDoc } from './doc'
import { bounds, boxOf, carried, centredOn, freeSpot } from './geometry'
import { Ground, LookButton } from './Ground'
import { Line, type LineEdge } from './Line'
import { AddBar, CardBar, EmptyHint, LinePanel, LinkBanner } from './Panels'

const NODE_TYPES = { card: Card }, EDGE_TYPES = { line: Line }
const NOTE = { width: 240, height: 100 }, PAGE = { width: 240, height: 100 }, PAGE_WITH_IMAGE = { width: 220, height: 240 }, VIEW = { width: 640, height: 380 }, GROUP = { width: 480, height: 320 }
/** Longest side of a picture just put on the canvas. */
const PHOTO = 320
/** Room between a new group's edge and the cards it is drawn around. */
const GROUP_ROOM = 40
/** Above the words on lines (canvas.css), so that a selected card's edges can be reached. */
const OVER_WORDS = 20_000
/** The bars along the top and bottom, and names of groups at the very top, stay clear of the cards. */
const FIT = { padding: { top: 56, right: 32, bottom: 76, left: 32 }, maxZoom: 1 } as const
const ZOOM = [0.1, 2] as const
const NOTHING: { nodes: string[], edges: string[] } = { nodes: [], edges: [] }
const HELD_NONE = new Map<string, Partial<Box>>()
/** Held for a box around cards, and for adding to what is selected. On a Mac, Ctrl with a click is a right click. */
const BOX_KEY = /Mac/.test(navigator.userAgent) ? 'Meta' : 'Control', ADD_KEYS = [BOX_KEY, 'Shift']
const ARIA = {
  'node.a11yDescription.default': '按回车或空格选中卡片，选中后用方向键移动，按 Delete 删除，按 Esc 取消选中。',
  'node.a11yDescription.keyboardDisabled': '按回车或空格选中卡片，按 Delete 删除，按 Esc 取消选中。',
  'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number, y: number }) => `已移到横 ${x}、纵 ${y}`,
  'edge.a11yDescription.default': '按回车或空格选中连线，选中后按 Delete 删除，按 Esc 取消选中。',
  'handle.ariaLabel': '拖出连线',
}
/** Typing happens there: its keys, undo included, are its own. */
const isTyping = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
const sides = ({ x: _, y: __, width, height }: Box) =>
  ([['top', Position.Top, width / 2, 0], ['right', Position.Right, width, height / 2], ['bottom', Position.Bottom, width / 2, height], ['left', Position.Left, 0, height / 2]] as const)
    .map(([id, position, x, y]) => ({ id, type: 'source' as const, position, x, y, width: 0, height: 0 }))

type Doc = ReturnType<typeof useCanvasDoc>

export function Board({ doc, look, onLook, full, setFull, onSave }: { doc: Doc, look: CanvasLook, onLook: (next: CanvasLook) => void, full: boolean, setFull: (v: boolean) => void, onSave: () => void }) {
  const { canvas, edit, canWrite } = doc
  const coarse = useMediaQuery('(pointer: coarse)')
  const flow = useReactFlow<CardNode, LineEdge>()
  const navigate = useNavigate()
  const pageLink = usePageLink()
  const box = useRef<HTMLDivElement>(null)

  const [picked, setPicked] = useState(NOTHING)
  /** The note or group name being written. */
  const [writing, setWriting] = useState<string | null>(null)
  /** The card a line is being drawn from by tapping. */
  const [linking, setLinking] = useState<string | null>(null)
  /** Places and sizes in the hand: they win over the page until let go. */
  const [held, setHeld] = useState(HELD_NONE)
  const [picking, setPicking] = useState<'page' | 'view' | 'image' | null>(null)
  const [help, setHelp] = useState(false)
  const [error, setError] = useState('')
  /** The line just drawn, whose words are asked for at once. */
  const [fresh, setFresh] = useState<string | null>(null)

  // ---- in use or not: only then does the wheel move the canvas instead of the page ----

  const [engaged, setEngaged] = useState(false)
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element
      if (!t.closest?.('[data-layer], .cm-tooltip')) setEngaged(!!box.current?.contains(t))
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [])
  const inUse = engaged || full
  useWheel(box, inUse, ...ZOOM)
  /** With the space bar held a drag moves the canvas wherever it starts, on a card too. */
  const panKey = inUse && !writing ? 'Space' : null, panning = useKeyPress(panKey)

  // ---- what is drawn ----

  const boxes = useMemo(() => new Map(canvas.nodes.map(n => [n.id, { ...boxOf(n), ...held.get(n.id) }])), [canvas, held])
  const nodeCache = useRef(new Map<string, { key: string, item: CanvasNode, node: CardNode }>())
  const nodes = useMemo(() => {
    const chosen = new Set(picked.nodes), next: typeof nodeCache.current = new Map()
    // Groups lie under everything, larger ones lower.
    const groups = canvas.nodes.filter(n => n.type === 'group').sort((a, b) => b.width * b.height - a.width * a.height).map(n => n.id)
    const out = canvas.nodes.map((item, i): CardNode => {
      const { id } = item, b = boxes.get(id)!, selected = chosen.has(id), isWriting = writing === id
      const zIndex = item.type === 'group' ? groups.indexOf(id) - groups.length : i + 1 + (selected ? OVER_WORDS : 0)
      // On a touch screen a finger on a card moves the canvas until the card is selected.
      const draggable = canWrite && !isWriting && !linking && !panning && (!coarse || selected)
      // The inside of a group is as good as empty canvas: until it is selected, it moves by its name.
      const dragHandle = item.type === 'group' && !selected ? '[data-name]' : undefined
      const key = [b.x, b.y, b.width, b.height, selected, isWriting, zIndex, draggable, dragHandle, canWrite].join()
      const was = nodeCache.current.get(id)
      const entry = was?.key === key && was.item === item ? was : {
        key, item, node: {
          id, type: 'card' as const, position: { x: b.x, y: b.y }, width: b.width, height: b.height, measured: { width: b.width, height: b.height },
          handles: sides(b), selected, zIndex, draggable, dragHandle, data: { item, writing: isWriting, canWrite },
        },
      }
      next.set(id, entry)
      return entry.node
    })
    nodeCache.current = next
    return out
  }, [canvas, boxes, picked, writing, linking, panning, canWrite, coarse])

  const edgeCache = useRef(new Map<string, { key: string, item: CanvasEdge, edge: LineEdge }>())
  const edges = useMemo(() => {
    const chosen = new Set(picked.edges), places = routes(canvas.edges, boxes), next: typeof edgeCache.current = new Map()
    const out = canvas.edges.flatMap((item): LineEdge[] => {
      const place = places.get(item.id)
      if (!place) return []
      const selected = chosen.has(item.id), key = JSON.stringify([place, selected]), was = edgeCache.current.get(item.id)
      const entry = was?.key === key && was.item === item ? was : {
        key, item, edge: { id: item.id, type: 'line' as const, source: item.fromNode, target: item.toNode, sourceHandle: place.from.side, targetHandle: place.to.side, selected, zIndex: 0, data: { item, route: place } },
      }
      next.set(item.id, entry)
      return [entry.edge]
    })
    edgeCache.current = next
    return out
  }, [canvas, boxes, picked])

  // Items deleted elsewhere leave the selection with them.
  const cards = canvas.nodes.filter(n => picked.nodes.includes(n.id)), lines = edges.filter(e => picked.edges.includes(e.id))

  // ---- moving and resizing ----

  /** Where everything that moves along started, while something is being dragged. */
  const carry = useRef<Map<string, Point> | null>(null)
  const pickUp = (ids: string[]) => {
    const all = new Set(carried(ids, canvas.nodes))
    return new Map(canvas.nodes.filter(n => all.has(n.id)).map(n => [n.id, { x: n.x, y: n.y }]))
  }
  const put = (places: Map<string, Partial<Box>>, step?: string) => {
    edit({ patch: [...places].map(([id, b]) => [id, Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v)]))]) }, step)
    setHeld(HELD_NONE)
  }
  const onNodesChange = (changes: NodeChangeset<CardNode>) => {
    const all = changes.toArray()
    const selects = all.filter(c => c.type === 'select')
    if (selects.length) setPicked(p => {
      const next = new Set(p.nodes)
      for (const c of selects) if (c.selected) next.add(c.id); else next.delete(c.id)
      return { ...p, nodes: [...next] }
    })
    const moves = all.flatMap(c => c.type === 'position' && c.position ? [{ id: c.id, at: c.position, dragging: c.dragging }] : [])
    // Sizes React Flow measures by itself carry no `resizing`.
    const sizes = all.flatMap(c => c.type === 'dimensions' && c.dimensions && c.resizing !== undefined ? [{ id: c.id, size: c.dimensions, resizing: c.resizing }] : [])
    if (sizes.length) {
      const next = new Map(sizes.map(s => [s.id, { ...held.get(s.id), ...moves.find(m => m.id === s.id)?.at, ...s.size }]))
      if (sizes.some(s => s.resizing)) setHeld(next)
      else put(next)
      return
    }
    if (!moves.length) return
    const start = carry.current ?? pickUp(moves.map(m => m.id)), first = moves.find(m => start.has(m.id))
    if (!first) return
    const from = start.get(first.id)!, dx = first.at.x - from.x, dy = first.at.y - from.y
    const places = new Map<string, Partial<Box>>([...start].map(([id, p]) => [id, { x: p.x + dx, y: p.y + dy }]))
    for (const m of moves) if (start.has(m.id)) places.set(m.id, m.at)
    carry.current = first.dragging ? start : null
    // Arrow keys move without dragging; a run of them is one step to undo.
    if (first.dragging) setHeld(places)
    else put(places, held === HELD_NONE ? 'nudge' : undefined)
  }
  // A box drawn over cards takes what it touches, but a group only when all of it is inside: the cards in a group are
  // picked by a box that starts beside it.
  const corner = useRef<Point | null>(null)
  const onSelectionEnd = (e: React.MouseEvent) => {
    const a = corner.current, b = pointOf(e)
    corner.current = null
    if (!a) return
    const [l, r] = [Math.min(a.x, b.x), Math.max(a.x, b.x)], [t, u] = [Math.min(a.y, b.y), Math.max(a.y, b.y)]
    const cut = new Set(canvas.nodes.filter(n => n.type === 'group' && !(n.x >= l && n.x + n.width <= r && n.y >= t && n.y + n.height <= u)).map(n => n.id))
    setPicked(p => p.nodes.some(id => cut.has(id)) ? { ...p, nodes: p.nodes.filter(id => !cut.has(id)) } : p)
  }
  const onEdgesChange = (changes: EdgeChangeset<LineEdge>) => {
    const selects = changes.toArray().filter(c => c.type === 'select')
    if (selects.length) setPicked(p => {
      const next = new Set(p.edges)
      for (const c of selects) if (c.selected) next.add(c.id); else next.delete(c.id)
      return { ...p, edges: [...next] }
    })
  }

  // ---- adding ----

  const middle = (): Point => { const r = box.current!.getBoundingClientRect(); return flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, { snapToGrid: false }) }
  const add = (item: CanvasNode, step?: string) => {
    edit({ add: [item] }, step)
    setPicked({ nodes: [item.id], edges: [] })
    // The nearest free place may be out of sight, on a phone also behind the buttons or the keyboard.
    const p = flow.flowToScreenPosition({ x: item.x + item.width / 2, y: item.y + item.height / 2 }), r = box.current!.getBoundingClientRect()
    if (coarse || p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) void flow.setCenter(item.x + item.width / 2, item.y + item.height / 2, { zoom: flow.getZoom(), duration: 200 })
  }
  const spot = (size: { width: number, height: number }, at = middle()) => freeSpot(centredOn(at, size), canvas.nodes.filter(n => n.type !== 'group').map(n => boxes.get(n.id)!))
  const addNote = (at?: Point) => {
    const id = newId('n_')
    add({ id, type: 'text', text: '', ...(at ? centredOn(at, NOTE) : spot(NOTE)) }, `note:${id}`)
    setWriting(id)
  }
  const addPage = async (page: string) => {
    setPicking(null)
    const card = await readCard(page).catch(() => null)
    add({ id: newId('n_'), type: 'file', file: `page:${page}`, ...spot(card?.image ? PAGE_WITH_IMAGE : PAGE) })
  }
  const addPhoto = async (file: { id: string, name: string, mime: string }, at?: Point) => {
    const img = new Image()
    img.src = fileUrl(file.id, 800)
    await img.decode().catch(() => {})
    const { naturalWidth: w, naturalHeight: h } = img, scale = PHOTO / Math.max(w, h, 1)
    add({ id: newId('n_'), type: 'file', file: fileRef(file), ...spot(w ? { width: Math.round(w * scale), height: Math.round(h * scale) } : { width: PHOTO, height: PHOTO }, at) })
  }
  const upload = async (files: File[], at?: Point) => {
    setPicking(null)
    setError('')
    try { for (const f of files) await addPhoto(await uploadFile(f), at) } catch (e) { setError(e instanceof Error ? e.message : '上传失败') }
  }
  const addGroup = () => {
    const id = newId('n_'), around = cards.length ? bounds(cards) : null
    add({ id, type: 'group', ...(around
      ? { x: around.x - GROUP_ROOM, y: around.y - GROUP_ROOM, width: around.width + 2 * GROUP_ROOM, height: around.height + 2 * GROUP_ROOM }
      : spot(GROUP)) }, `name:${id}`)
    setWriting(id)
  }
  const link = (line: { fromNode: string, fromSide?: CanvasSide, toNode: string, toSide?: CanvasSide }) => {
    setLinking(null)
    if (line.fromNode === line.toNode) return
    const id = newId('e_')
    edit({ add: [{ id, ...line }] }, `line:${id}`)
    setPicked({ nodes: [], edges: [id] })
    setFresh(id)
  }
  const onConnect = (c: Connection) => link({ fromNode: c.source, fromSide: c.sourceHandle as CanvasSide, toNode: c.target, toSide: c.targetHandle as CanvasSide })
  // Let go over a card but not at its edge: joined all the same, and the line picks its side.
  const onConnectEnd = (e: MouseEvent | TouchEvent, s: FinalConnectionState) => {
    if (s.isValid || !s.fromNode) return
    const { clientX, clientY } = 'changedTouches' in e ? e.changedTouches[0] : e
    const to = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.react-flow__node')?.dataset.id
    if (to) link({ fromNode: s.fromNode.id, fromSide: s.fromHandle?.id as CanvasSide, toNode: to })
  }

  // ---- changing and removing ----

  const remove = () => {
    const gone = new Set(cards.map(n => n.id))
    edit({ remove: [...gone, ...lines.map(e => e.id), ...canvas.edges.filter(e => gone.has(e.fromNode) || gone.has(e.toNode)).map(e => e.id)] })
    setPicked(NOTHING)
  }
  const paint = (color: string | undefined) => edit({ patch: [...cards, ...lines].map(i => [i.id, { color }]) })

  useEffect(() => {
    if (!writing) return
    const down = (e: PointerEvent) => {
      const t = e.target as Element
      if (!t.closest?.(`[data-layer], .cm-tooltip, .react-flow__node[data-id="${CSS.escape(writing)}"]`)) setWriting(null)
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [writing])

  // On a phone the whole canvas in view makes the text of a note a few pixels high: come close enough to read it.
  useEffect(() => {
    const item = writing && coarse ? doc.read(writing) : undefined
    if (!item || !('type' in item)) return
    const zoom = Math.max(1, flow.getZoom()), view = box.current!.getBoundingClientRect(), w = view.width / zoom, h = view.height / zoom
    // A group's name stands above its corner. What is larger than the canvas shows its beginning.
    const at = item.type === 'group' ? { x: item.x, y: item.y - 40, width: 240, height: 40 } : item
    void flow.setCenter(at.x + Math.min(at.width, w - 32) / 2, at.y + Math.min(at.height, h - 120) / 2, { zoom, duration: 200 })
  }, [writing, coarse])

  const latest = useRef({ writing, openPage: (_: string, __: React.MouseEvent) => {} })
  latest.current.writing = writing
  latest.current.openPage = (id, e) => {
    // The page opened is what the keys are for now: Escape closes it at once.
    setPicked(NOTHING)
    setEngaged(false)
    if (full) setFull(false)
    pageLink(id).onClick(e)
    if (!e.defaultPrevented) { e.preventDefault(); navigate(`/p/${id}`) }
  }
  const api = useMemo<BoardApi>(() => ({ edit, write: setWriting, fail: setError, openPage: (id, e) => latest.current.openPage(id, e), closed: id => {
    const n = doc.read(id)
    // A note left without a word was not meant.
    if (latest.current.writing !== id && n && 'type' in n && n.type === 'text' && !n.text.trim()) edit({ remove: [id] }, `note:${id}`)
  } }), [edit])

  const screen = useFullscreen()
  useEffect(() => full ? screen.leave : undefined, [full])
  const onKey = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'target' | 'defaultPrevented' | 'preventDefault' | 'stopPropagation'>) => {
    // The focus stays on the button that opened the help, but the keys are for the help now.
    if (help) return
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase()
    if (mod && key === 's') { e.preventDefault(); onSave(); return }
    if (key === 'escape') {
      if (e.defaultPrevented) return
      const done = writing ? () => setWriting(null) : linking ? () => setLinking(null)
        : cards.length || lines.length ? () => setPicked(NOTHING) : screen.on ? screen.leave : full ? () => setFull(false) : engaged ? () => { setEngaged(false); (document.activeElement as HTMLElement | null)?.blur() } : null
      // Taken here, so a side panel around the canvas stays open.
      if (done) { e.stopPropagation(); e.preventDefault(); done() }
      return
    }
    if (isTyping(e.target)) return
    if (key === 'f' && !mod && full && screen.can) { e.preventDefault(); screen.toggle(); return }
    if (!canWrite) return
    const act = key === 'delete' || key === 'backspace' ? (cards.length || lines.length) && remove
      : mod && key === 'z' ? (e.shiftKey ? doc.redo : doc.undo) : mod && key === 'y' ? doc.redo : null
    if (act) { e.preventDefault(); act() }
  }
  // What had the focus may be gone (a deleted card, a note put down): the keys then go to the document, and still
  // belong here. Heard on the way down, before a side panel takes Escape for itself.
  const keys = useRef(onKey)
  keys.current = onKey
  useEffect(() => {
    if (!inUse) return
    const down = (e: KeyboardEvent) => { if (e.target === document.body && !e.isComposing && !document.querySelector('[data-layer]')) keys.current(e) }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [inUse])

  // ---- the middle stays in the middle when the canvas changes size: full screen, a side panel opening beside it ----

  const width = useViewportStore(s => s.width), height = useViewportStore(s => s.height)
  const was = useRef({ width, height })
  useLayoutEffect(() => {
    const { width: w, height: h } = was.current
    was.current = { width, height }
    if (!w || !h || !width || !height || (w === width && h === height)) return
    const { x, y, zoom } = flow.getViewport()
    void flow.setViewport({ x: x + (width - w) / 2, y: y + (height - h) / 2, zoom })
  }, [width, height])

  const pointOf = (e: { clientX: number, clientY: number }) => flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false })
  const images = (list: FileList | undefined) => [...list ?? []].filter(f => f.type.startsWith('image/'))
  const only = cards.length === 1 && !lines.length ? cards[0] : null, line = lines.length === 1 && !cards.length ? lines[0] : null
  const idle = !writing && !linking && !held.size
  const fit = () => void flow.fitView({ ...FIT, duration: 200 })

  return (
    <BoardContext value={api}>
      <div ref={box} tabIndex={-1} data-in-use={inUse || undefined} data-linking={linking ? '' : undefined} data-hand={panning ? '' : undefined} data-writable={canWrite || undefined} data-theme={look.theme}
        className={cx('canvas relative h-full w-full outline-none', inUse && !full && 'canvas-in-use')}
        // Dialogs opened from here are not in the canvas, though React sends their keys along.
        onKeyDown={e => { if (e.currentTarget.contains(e.target as Element) && !e.nativeEvent.isComposing) onKey(e) }}
        // React Flow keeps the canvas still under a press on what is marked `nopan`. A line or the inside of a group
        // must not stop a drag that happens to start on it, so the mark goes; a press without moving still selects it.
        onPointerDownCapture={e => {
          const t = e.target as Element, node = t.closest<HTMLElement>('.react-flow__node')
          t.closest('.react-flow__edge')?.classList.remove('nopan')
          const item = node && nodes.find(n => n.id === node.dataset.id)
          if (item?.data.item.type === 'group') node!.classList.toggle('nopan', !!item.draggable && (!item.dragHandle || !!t.closest(item.dragHandle)))
        }}
        onPointerDown={e => { if (!isTyping(e.target) && e.currentTarget.contains(e.target as Element)) box.current?.focus({ preventScroll: true }) }}
        onDragStart={e => e.preventDefault()}
        onDoubleClick={e => {
          const t = e.target as Element
          // The pane itself: cards are inside it too. In a group is as good as beside it, except on its name.
          const blank = t.matches('.react-flow__pane') || (t.closest('.canvas-group') && !t.closest('[data-name]'))
          if (canWrite && blank && !writing) addNote(pointOf(e))
        }}
        onDragOver={e => { if (canWrite) e.preventDefault() }}
        onDrop={e => { if (!canWrite || e.defaultPrevented) return; e.preventDefault(); void upload(images(e.dataTransfer.files), pointOf(e)) }}
        onPaste={e => { const files = images(e.clipboardData.files); if (canWrite && files.length && !isTyping(e.target) && e.currentTarget.contains(e.target as Element)) { e.preventDefault(); void upload(files) } }}>
        <ReactFlow<CardNode, LineEdge>
          nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onConnectEnd={onConnectEnd}
          onNodeClick={(_, n) => { if (linking) link({ fromNode: linking, toNode: n.id }) }}
          onNodeDoubleClick={(e, n) => {
            const { item } = n.data
            if (!canWrite) return
            if (item.type === 'text' || (item.type === 'group' && (e.target as Element).closest('[data-name]'))) setWriting(item.id)
            else if (item.type === 'file' && item.file.startsWith('page:')) api.openPage(item.file.slice(5), e)
          }}
          nodesDraggable={canWrite} nodesConnectable={canWrite && !coarse} elementsSelectable={canWrite} nodesFocusable={canWrite} edgesFocusable={canWrite}
          connectionMode={ConnectionMode.Loose} connectOnClick={false} connectionRadius={24} isValidConnection={c => c.source !== c.target}
          // As in ComfyUI: a drag on the empty canvas moves it, the wheel zooms (useWheel tells a trackpad apart), and with Ctrl or ⌘ held a drag draws a
          // box around cards.
          panOnDrag={canWrite && !coarse ? [0, 1] : true} selectionKeyCode={canWrite && !coarse ? BOX_KEY : null} multiSelectionKeyCode={ADD_KEYS} selectionMode={SelectionMode.Partial}
          onSelectionStart={e => { corner.current = pointOf(e) }} onSelectionEnd={onSelectionEnd}
          snapToGrid={look.snap} snapGrid={[CANVAS_GRID, CANVAS_GRID]} elevateNodesOnSelect={false} elevateEdgesOnSelect={false}
          deleteKeyCode={null} panActivationKeyCode={panKey} zoomOnDoubleClick={false}
          zoomOnScroll={inUse} zoomOnPinch preventScrolling={inUse}
          minZoom={ZOOM[0]} maxZoom={ZOOM[1]} fitView fitViewOptions={FIT} ariaLabelConfig={ARIA} attributionPosition={coarse ? 'top-left' : 'bottom-right'}>
          <Ground pattern={look.pattern} />
        </ReactFlow>

        {canWrite && !canvas.nodes.length && !writing && <EmptyHint coarse={coarse} onImport={async file => {
          const read = canvasBody(await file.text())
          if ('error' in read) setError(`这个文件不能导入：${read.error}`)
          else { setError(''); doc.fill(read.body); requestAnimationFrame(fit) }
        }} />}
        {canWrite && idle && cards.length > 0 && (
          <CardBar key={cards.map(c => c.id).join()} docked={coarse} box={bounds(cards.map(c => boxes.get(c.id)!))} cards={cards} lines={lines.length}
            onPaint={paint} onRemove={remove} onGroup={cards.length > 1 ? addGroup : undefined}
            onLink={only ? () => setLinking(only.id) : undefined}
            onWrite={only && (only.type === 'text' || only.type === 'group') ? () => setWriting(only.id) : undefined}
            onOpen={only?.type === 'file' && only.file.startsWith('page:') ? e => api.openPage(only.file.slice(5), e) : undefined} />
        )}
        {canWrite && idle && line && <LinePanel key={line.id} docked={coarse} item={line.data!.item} at={lineShape(line.data!.item, line.data!.route).at(0.5)} focus={fresh === line.id && !coarse} onPaint={paint} onRemove={remove} />}
        {linking && <LinkBanner onCancel={() => setLinking(null)} />}
        {error && <div role="alert" className="absolute z-10 top-3 inset-x-3 mx-auto w-fit rounded-lg border border-line bg-surface shadow-lg shadow-black/5 px-3 py-2 text-[13px] text-danger" onClick={() => setError('')}>{error}</div>}
        {canWrite && <AddBar coarse={coarse} onNote={() => addNote()} onPage={() => setPicking('page')} onView={() => setPicking('view')} onImage={() => setPicking('image')} onGroup={addGroup}
          undo={doc.canUndo ? doc.undo : undefined} redo={doc.canRedo ? doc.redo : undefined} />}
        <ViewBar full={full} onFull={() => setFull(!full)} screen={full && screen.can ? screen : undefined} onFit={fit} onHelp={() => setHelp(true)}>{canWrite && <LookButton look={look} onLook={onLook} />}</ViewBar>
      </div>
      <SyntaxHelp model="canvas" open={help} onClose={() => setHelp(false)} />
      <PagePicker open={picking === 'page'} onClose={() => setPicking(null)} onPick={id => void addPage(id)} title="放一个页面" />
      <ViewPicker open={picking === 'view'} onClose={() => setPicking(null)} onPick={id => { setPicking(null); add({ id: newId('n_'), type: 'file', file: `view:${id}`, ...spot(VIEW) }) }} />
      <FilePicker images open={picking === 'image'} onClose={() => setPicking(null)} onPick={f => { setPicking(null); void addPhoto(f) }} onUpload={files => upload(files)} />
    </BoardContext>
  )
}
