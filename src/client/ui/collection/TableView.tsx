import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { ArrowDown, ArrowUp, GripVertical, Plus } from 'lucide-react'
import { patchProps, samePropValue, type ViewRow } from '../../api'
import { SYS, SYSTEM_FIELDS, type CollectionSchema, type PropertyDef, type PropValue, type ViewDef } from '@/shared/model'
import { columnValue, columnsOf } from '@/shared/view'
import { PropEditor, PropValueView } from '../props/PropEditor'
import { Button, inOtherLayer, useMediaQuery, cx } from '../primitives'
import { draggedId, endDrag, registerTouchDrop, reorder, startDrag, touchDragProps } from '../dnd'
import { usePageLink } from '../peek'
import { NewPropertyMenu, PropIcon, PropertyMenu, addProperty, type CollectionHost } from '../props/PropertyMenu'

const DRAG_KIND = 'row'
const COLUMN_KIND = 'column'

export function TableView({ rows, schema, view, collectionId, onRowsChange, onViewChange, onMove: onMoveRow, readOnly, locked, host, openFilters }: {
  rows: ViewRow[]
  schema: CollectionSchema
  view: ViewDef
  collectionId: string
  onRowsChange?: () => void
  onViewChange?: (v: ViewDef) => void
  /** Present only when manual order applies (no sorts); enables the drag handle. */
  onMove?: (id: string, target: string, side: 'before' | 'after') => void
  readOnly?: boolean
  /** The rows may be out of date: no editing or moving them until they are read again. */
  locked?: boolean
  /** The collection's schema, for the header's property menus (none in read-only embeds). */
  host?: CollectionHost
  openFilters?: () => void
}) {
  const onMove = locked ? undefined : onMoveRow
  const pageLink = usePageLink()
  const [over, setOver] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  const [overCol, setOverCol] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  const coarse = useMediaQuery('(pointer: coarse)')
  useEffect(() => {
    if (!onMove || !coarse) return
    return registerTouchDrop(DRAG_KIND, {
      zone: (el, _x, y) => { const r = el.getBoundingClientRect(); return y - r.top < r.height / 2 ? 'before' : 'after' },
      over: (target, zone) => setOver(target && zone ? { id: target, side: zone as 'before' | 'after' } : null),
      drop: (dragged, target, zone) => onMove(dragged, target, zone as 'before' | 'after'),
    })
  }, [onMove, coarse])
  const defs = columnsOf(view, schema)
  const sortOf = (prop: string) => view.sorts.find(s => s.property === prop)?.direction
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const viewHost = onViewChange && { view, onChange: onViewChange, openFilters }

  // Dragging a header reorders this view's columns only; the title column stays first.
  const dropColumn = () => {
    const dragged = draggedId(COLUMN_KIND)
    const target = overCol
    setOverCol(null)
    if (!onViewChange || !dragged || !target || dragged === target.id) return
    onViewChange({ ...view, columns: reorder(view.columns.map(id => ({ id })), dragged, target.id, target.side).map(c => c.id) })
  }
  const head = (label: string, prop: string, type: PropertyDef['type'] | 'title', cls?: string) => {
    const movable = !!onViewChange && prop !== SYS.title && !coarse
    return (
    <th className={cx('text-left font-normal text-muted text-[13px] px-2.5 h-9 border-b border-line whitespace-nowrap', movable && 'cursor-grab active:cursor-grabbing', cls,
        overCol?.id === prop && (overCol.side === 'before' ? 'shadow-[inset_2px_0_0_var(--myo-accent)]' : 'shadow-[inset_-2px_0_0_var(--myo-accent)]'))}
      draggable={movable}
      onDragStart={movable ? e => startDrag(e, COLUMN_KIND, prop, e.currentTarget) : undefined}
      onDragEnd={movable ? () => { endDrag(); setOverCol(null) } : undefined}
      onDragOver={movable ? e => {
        const dragged = draggedId(COLUMN_KIND)
        if (!dragged || dragged === prop) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        const side = e.clientX - r.left < r.width / 2 ? 'before' : 'after'
        if (overCol?.id !== prop || overCol.side !== side) setOverCol({ id: prop, side })
      } : undefined}
      onDragLeave={movable ? e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol(o => o?.id === prop ? null : o) } : undefined}
      onDrop={movable ? e => { e.preventDefault(); dropColumn() } : undefined}>
      <button onClick={() => { if (host || viewHost) setMenuFor(prop) }} className={cx('inline-flex items-center gap-1.5 max-w-60', (host || viewHost) && 'hover:text-ink')}>
        <PropIcon type={type} size={13} />
        <span className="truncate">{label}</span>
        {sortOf(prop) === 'asc' && <ArrowUp size={12} />}
        {sortOf(prop) === 'desc' && <ArrowDown size={12} />}
      </button>
      {host && <PropertyMenu open={menuFor === prop} onClose={() => setMenuFor(m => m === prop ? null : m)} host={host} propId={prop} view={viewHost} onOpenProperty={setMenuFor} />}
    </th>
    )
  }

  return (
    <div data-table className="overflow-x-auto scroll-thin">
      <table className="w-full border-collapse text-[14px]">
        <thead>
          <tr>
            {head('标题', SYS.title, 'title', 'min-w-48')}
            {defs.map(d => <Fragment key={d.id}>{head(d.name, d.id, d.type)}</Fragment>)}
            {host?.canEditSchema && (
              <th className="w-9 px-1 h-9 border-b border-line">
                <button title="新增属性" onClick={() => setAdding(true)} className="size-7 inline-flex items-center justify-center rounded text-muted hover:bg-sunken hover:text-ink"><Plus size={14} /></button>
                <NewPropertyMenu open={adding} onClose={() => setAdding(false)} onPick={type => setMenuFor(addProperty(host, type, { view }))} />
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}
              data-drop-kind={DRAG_KIND} data-drop-id={r.id}
              {...(onMove && coarse ? touchDragProps(DRAG_KIND, r.id) : {})}
              className={cx('group hover:bg-sunken/50', onMove && coarse && 'select-none',
                over?.id === r.id && (over.side === 'before' ? '[&>td]:shadow-[inset_0_2px_0_var(--myo-accent)]' : '[&>td]:shadow-[inset_0_-2px_0_var(--myo-accent)]'))}
              onDragOver={onMove && (e => {
                const dragged = draggedId(DRAG_KIND)
                if (!dragged || dragged === r.id) return
                e.preventDefault()
                const rect = e.currentTarget.getBoundingClientRect()
                const side = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after'
                if (over?.id !== r.id || over.side !== side) setOver({ id: r.id, side })
              })}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(o => o?.id === r.id ? null : o) }}
              onDrop={onMove && (e => {
                e.preventDefault()
                const dragged = draggedId(DRAG_KIND)
                if (dragged && over) onMove(dragged, over.id, over.side)
                setOver(null)
              })}>
              <td className="px-2.5 h-9 border-b border-line">
                <div className="flex items-center gap-1">
                  {onMoveRow && (
                    <span draggable={!locked} title="拖动排序"
                      onDragStart={e => startDrag(e, DRAG_KIND, r.id, e.currentTarget.closest('tr'))}
                      onDragEnd={() => { endDrag(); setOver(null) }}
                      className={cx('-ml-2 shrink-0 cursor-grab text-muted opacity-0 group-hover:opacity-100 pointer-coarse:hidden active:cursor-grabbing', locked && 'invisible')}>
                      <GripVertical size={14} />
                    </span>
                  )}
                  <Link {...pageLink(r.id)} draggable={false} className="text-left font-medium hover:text-accent truncate max-w-80 block">{r.title || <span className="text-muted">未命名</span>}</Link>
                </div>
              </td>
              {defs.map(d => (
                <td key={d.id} className="border-b border-line p-0 max-w-72">
                  {readOnly || locked || SYSTEM_FIELDS.some(f => f.id === d.id)
                    ? <ReadCell def={d} value={columnValue(r, d.id)} />
                    : <Cell def={d} row={r} collectionId={collectionId} onSaved={onRowsChange} canEditSchema={host?.canEditSchema} />}
                </td>
              ))}
              {host?.canEditSchema && <td className="border-b border-line" />}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={defs.length + (host?.canEditSchema ? 2 : 1)} className="px-2.5 py-6 text-sm text-muted">没有内容</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

const CELL = 'px-2.5 h-9 max-w-72 flex items-center overflow-hidden whitespace-nowrap'

/**
 * Whether a cell's content is cut off: wider than the cell (chips, relations; the cell fades out at its right
 * edge), or text cut with an ellipsis inside it. Either way a click shows it all.
 */
function useClipped(ref: React.RefObject<HTMLElement | null>, value: unknown) {
  const [clip, setClip] = useState({ wide: false, any: false })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => {
      const wide = el.scrollWidth > el.clientWidth + 1
      const any = wide || [...el.querySelectorAll<HTMLElement>('.truncate')].some(c => c.scrollWidth > c.clientWidth + 1)
      setClip(c => c.wide === wide && c.any === any ? c : { wide, any })
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, value])
  return clip
}

/**
 * A layer over a cell, portaled to body: the table scrolls sideways and clips anything inside it. Starts at the
 * cell's top-left, at least as wide as the cell, kept inside the window; follows the cell while anything scrolls.
 * Transparent, not hidden, until measured: a hidden field cannot take focus when the editor opens.
 */
function CellLayer({ anchor, layer, children, className, onKeyDown }: {
  anchor: React.RefObject<HTMLElement | null>, layer: React.RefObject<HTMLDivElement | null>, children: ReactNode, className?: string, onKeyDown?: (e: React.KeyboardEvent) => void,
}) {
  const [pos, setPos] = useState<{ left: number, top: number, minWidth: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current, el = layer.current
      if (!a || !el) return
      const r = a.getBoundingClientRect(), m = 8
      setPos({
        left: Math.max(m, Math.min(r.left, innerWidth - el.offsetWidth - m)),
        top: Math.max(m, Math.min(r.top, innerHeight - el.offsetHeight - m)),
        minWidth: r.width,
      })
    }
    place()
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [anchor, layer])
  return createPortal(
    <div ref={layer} data-layer onKeyDown={onKeyDown}
      className={cx('fixed z-[60] w-max max-w-[min(24rem,calc(100vw-1rem))] rounded-lg border border-line bg-surface shadow-lg p-2', className)}
      style={pos ?? { left: 0, top: 0, opacity: 0 }}>
      {children}
    </div>,
    document.body,
  )
}

/**
 * Closes a cell's layer on a press outside it or on Escape. A press inside the same table is used up (no click
 * reaches the cell or button under it, nor the synthetic click after a touch), so tapping away from an editor on a
 * phone does not open the next cell; a press anywhere else (sidebar, toolbar, links) closes the layer and goes
 * through. Layers opened from the editor (a dropdown, a page picker) are not outside.
 */
function useCellDismiss(cell: React.RefObject<HTMLElement | null>, layer: React.RefObject<HTMLElement | null>, close: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    const outside = (target: Element) => {
      const own = cell.current
      return !!own && !own.contains(target) && !layer.current?.contains(target) && !inOtherLayer(target, own)
    }
    const press = (e: PointerEvent) => {
      const target = e.target as Element
      if (!outside(target)) return
      close()
      if (!cell.current?.closest('[data-table]')?.contains(target)) return
      // Until this press's click, or the next press when none comes (a scroll or a drag).
      const swallow = (c: Event) => { c.preventDefault(); c.stopPropagation(); done() }
      const done = () => { removeEventListener('click', swallow, true); removeEventListener('pointerdown', done, true) }
      addEventListener('click', swallow, true)
      addEventListener('pointerdown', done, true)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const target = e.target as Element
      if (layer.current?.contains(target) || outside(target)) close()
    }
    // Capture: runs before the press reaches anything in the page.
    addEventListener('pointerdown', press, true)
    document.addEventListener('keydown', key)
    return () => { removeEventListener('pointerdown', press, true); document.removeEventListener('keydown', key) }
  }, [cell, layer, close, active])
}

/** Read-only cell (embedded views, system fields): a cut-off value opens in full on click. */
function ReadCell({ def, value }: { def: PropertyDef, value: PropValue | undefined }) {
  const ref = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const clip = useClipped(ref, value)
  useCellDismiss(ref, layer, useCallback(() => setOpen(false), []), open)
  return (
    <>
      <div ref={ref} onClick={() => { if (clip.any) setOpen(true) }} className={cx(CELL, clip.wide && 'cell-clipped', clip.any && 'cursor-pointer')}>
        <PropValueView def={def} value={value} compact />
      </div>
      {open && <CellLayer anchor={ref} layer={layer} className="text-sm whitespace-normal break-words"><PropValueView def={def} value={value} /></CellLayer>}
    </>
  )
}

/** Click to edit; the value is written when the editor closes (checkbox writes immediately). */
function Cell({ def, row, collectionId, onSaved, canEditSchema }: { def: PropertyDef, row: ViewRow, collectionId: string, onSaved?: () => void, canEditSchema?: boolean }) {
  const [editing, setEditing] = useState(false)
  const [local, setLocal] = useState<PropValue | undefined>(row.props[def.id])
  const [err, setErr] = useState('')
  // What the cell held when its editor opened, and an edit held back because the cell has changed since.
  const seen = useRef<PropValue | undefined>(undefined)
  const [clash, setClash] = useState<{ mine: PropValue | undefined } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const cell = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const value = editing ? local : row.props[def.id]
  const clip = useClipped(cell, value)

  const commit = async (v: PropValue | undefined, before: PropValue | undefined) => {
    // Unchanged here: leave the cell alone, whatever it holds by now.
    if (samePropValue(v, before) || samePropValue(v, row.props[def.id])) return
    try {
      const now = await patchProps(row.id, { [def.id]: v ?? null }, { [def.id]: before ?? null })
      if (now) { row.props[def.id] = now[def.id] ?? null; setClash({ mine: v }); return }
      row.props[def.id] = v ?? null
      setErr('')
      onSaved?.()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '保存失败')
    }
  }
  const close = () => { if (editing) { setEditing(false); void commit(local, seen.current) } }
  // The listener stays put while the value changes; it calls the latest close.
  const closeRef = useRef(close)
  closeRef.current = close
  useCellDismiss(ref, layer, useCallback(() => closeRef.current(), []), editing)
  useCellDismiss(ref, layer, useCallback(() => setClash(null), []), !!clash)
  useEffect(() => {
    if (!editing) return
    const el = layer.current?.querySelector<HTMLElement>('input, textarea, button')
    el?.focus()
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select()
  }, [editing])

  if (def.type === 'checkbox') {
    return (
      <div className="px-2.5 h-9 flex items-center">
        <input type="checkbox" checked={row.props[def.id] === true} onChange={e => void commit(e.target.checked, row.props[def.id])} className="accent-[var(--myo-accent)]" />
      </div>
    )
  }

  // The editor is a layer over the cell (portaled, data-layer): clicks in it are not outside clicks for `ref`.
  return (
    <div ref={ref} title={err}>
      <div ref={cell} onClick={() => { seen.current = row.props[def.id]; setLocal(seen.current); setEditing(true) }} className={cx(CELL, 'cursor-text', clip.wide && 'cell-clipped', err && 'ring-1 ring-danger')}>
        <PropValueView def={def} value={value} compact />
      </div>
      {editing && (
        <CellLayer anchor={cell} layer={layer} className="min-w-64"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && def.type !== 'text') close() }}>
          <PropEditor def={def} value={local} collectionId={collectionId} onChange={setLocal} canEditSchema={canEditSchema} />
        </CellLayer>
      )}
      {clash && (
        <CellLayer anchor={cell} layer={layer} className="min-w-64 text-sm space-y-2">
          <div className="text-xs text-muted">内容已在别处更新，要保留哪一个？</div>
          <div className="flex gap-2"><span className="shrink-0 text-muted">现在</span><PropValueView def={def} value={row.props[def.id]} /></div>
          <div className="flex gap-2"><span className="shrink-0 text-muted">您的</span><PropValueView def={def} value={clash.mine} /></div>
          <div className="flex justify-end gap-1">
            <Button size="sm" onClick={() => setClash(null)}>保留现在的</Button>
            <Button size="sm" variant="solid" onClick={() => { const { mine } = clash; setClash(null); void commit(mine, row.props[def.id]) }}>用我的</Button>
          </div>
        </CellLayer>
      )}
    </div>
  )
}
