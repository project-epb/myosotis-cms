import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { VIEW_NAME, VIEW_TYPES, type ViewDef } from '@/shared/model'
import { draggedId, endDrag, registerTouchDrop, reorder, startDrag, touchDragProps } from '../dnd'
import { MenuItem } from '../doc/PageMenu'
import { ConfirmModal, Popover, cx } from '../primitives'
import { ViewIcon } from './ViewIcon'

const DRAG_KIND = 'view'
type Side = 'before' | 'after'
const sideOf = (el: Element, x: number): Side => { const r = el.getBoundingClientRect(); return x - r.left < r.width / 2 ? 'before' : 'after' }

/** The name of a view while it is being changed: Enter or leaving keeps it, Escape or an empty name does not. */
function NameBox({ name, onDone }: { name: string, onDone: (name: string | null, back: boolean) => void }) {
  const [text, setText] = useState(name)
  // Taking a focused box off the page may blur it too, after Enter or Escape already settled the name.
  const settled = useRef(false)
  const settle = (keep: boolean, back: boolean) => {
    if (settled.current) return
    settled.current = true
    const next = text.trim()
    onDone(keep && next && next !== name ? next : null, back)
  }
  return <input autoFocus value={text} aria-label="视图名称" onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={() => settle(true, false)}
    onKeyDown={e => {
      // Enter also confirms a word in an input method; Safari reports that one only by its key code.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); settle(e.key === 'Enter', true) }
    }}
    className="field-sizing-content min-w-[3em] max-w-[16em] rounded-sm bg-sunken px-1 -mx-1 outline-none" />
}

/** The views of a collection. Their order is everyone's, and the first is the one a newcomer sees. */
export function ViewTabs({ views, current, editable, onPick, onRename, onRemove, onReorder }: {
  views: ViewDef[], current: string | undefined, editable: boolean,
  onPick: (id: string) => void, onRename: (v: ViewDef) => void, onRemove: (id: string) => void, onReorder: (views: ViewDef[]) => void,
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ViewDef | null>(null)
  const tabs = useRef(new Map<string, HTMLElement>())
  const [over, setOver] = useState<{ id: string, side: Side } | null>(null)
  const drop = (dragged: string, target: string, side: Side) => {
    const next = reorder(views, dragged, target, side)
    if (next.some((v, i) => v !== views[i])) onReorder(next)
  }
  // Registered anew on every render: it drops into the views as they are now.
  useEffect(() => editable ? registerTouchDrop(DRAG_KIND, {
    zone: (el, x) => sideOf(el, x),
    over: (target, zone) => setOver(target && zone ? { id: target, side: zone as Side } : null),
    drop: (dragged, target, zone) => drop(dragged, target, zone as Side),
  }) : undefined)
  const step = (id: string, by: -1 | 1) => {
    const target = views[views.findIndex(v => v.id === id) + by]
    if (target) drop(id, target.id, by < 0 ? 'before' : 'after')
  }
  const drag = (id: string) => ({ draggable: true, onDragStart: (e: React.DragEvent) => startDrag(e, DRAG_KIND, id, e.currentTarget), onDragEnd: () => { endDrag(); setOver(null) } })
  const canMove = editable && views.length > 1

  const tab = (v: ViewDef) => {
    const active = v.id === current
    const naming = editable && renaming === v.id
    return (
      <div key={v.id} ref={el => { if (el) tabs.current.set(v.id, el); else tabs.current.delete(v.id) }} tabIndex={0} data-drop-kind={DRAG_KIND} data-drop-id={v.id} aria-current={active || undefined}
        title={naming || !editable ? undefined : `双击名称或按 F2 重命名${canMove ? '；拖动或按 Alt+←/→ 调整顺序' : ''}`}
        className={cx('group flex items-center h-9 px-2 -mb-px border-b-2 text-[13.5px] cursor-pointer outline-none focus-visible:bg-sunken', active ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink',
          editable && !naming && 'select-none touch-manipulation',
          over?.id === v.id && (over.side === 'before' ? 'shadow-[inset_2px_0_0_var(--myo-accent)]' : 'shadow-[inset_-2px_0_0_var(--myo-accent)]'))}
        onClick={() => onPick(v.id)}
        onKeyDown={e => {
          // Keys in the name box are the box's: Option with an arrow moves by words there.
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(v.id) }
          else if (editable && e.key === 'F2') { e.preventDefault(); onPick(v.id); setRenaming(v.id) }
          else if (canMove && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); step(v.id, e.key === 'ArrowLeft' ? -1 : 1) }
        }}
        onDragOver={e => {
          const dragged = draggedId(DRAG_KIND)
          if (!dragged || dragged === v.id) return
          e.preventDefault()
          const side = sideOf(e.currentTarget, e.clientX)
          if (over?.id !== v.id || over.side !== side) setOver({ id: v.id, side })
        }}
        onDragLeave={() => setOver(o => o?.id === v.id ? null : o)}
        onDrop={e => {
          const dragged = draggedId(DRAG_KIND)
          if (!dragged) return
          e.preventDefault()
          if (dragged !== v.id) drop(dragged, v.id, sideOf(e.currentTarget, e.clientX))
          setOver(null)
        }}
        // A draggable ancestor keeps some browsers from placing the caret or selecting in the name box.
        {...(canMove && !naming ? { ...drag(v.id), ...touchDragProps(DRAG_KIND, v.id) } : {})}>
        <ViewIcon type={v.type} className="mr-1.5" />
        {naming
          ? <NameBox name={v.name} onDone={(name, back) => {
              setRenaming(null)
              if (name) onRename({ ...v, name })
              if (back) tabs.current.get(v.id)?.focus()
            }} />
          : <span onDoubleClick={editable ? () => setRenaming(v.id) : undefined}>{v.name}</span>}
        {/* Keeps its room on the other tabs: were it to appear on the picked one only, the first press of a double click
            would move the tabs from under the second. */}
        {canMove && <button type="button" title="删除视图" aria-label={`删除视图「${v.name}」`} onClick={e => { e.stopPropagation(); setRemoving(v) }} className={cx('ml-1 text-muted hover:text-danger', active ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100' : 'invisible')}><X size={12} /></button>}
      </div>
    )
  }
  return (
    <>
      {views.map(tab)}
      <ConfirmModal open={!!removing} title={`删除视图「${removing?.name ?? ''}」`} confirmLabel="删除" onClose={() => setRemoving(null)} onConfirm={() => onRemove(removing!.id)}>
        它的筛选、排序和显示方式会一起删除，集合里的页面都还在。嵌入了它的页面，那里会显示「视图不存在或已删除」。
      </ConfirmModal>
    </>
  )
}

/** The + after the tabs: every kind of view, one of which it adds. */
export function NewViewMenu({ onAdd }: { onAdd: (type: ViewDef['type']) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button type="button" title="新建视图" aria-label="新建视图" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}
        className={cx('size-7 pointer-coarse:size-8 inline-flex items-center justify-center rounded text-muted hover:bg-sunken hover:text-ink', open && 'bg-sunken text-ink')}><Plus size={15} /></button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-36 p-1">
        <div role="menu" aria-label="新建视图">
          {VIEW_TYPES.map(type => <MenuItem key={type} icon={<ViewIcon type={type} />} onClick={() => { setOpen(false); onAdd(type) }}>{VIEW_NAME[type]}</MenuItem>)}
        </div>
      </Popover>
    </div>
  )
}
