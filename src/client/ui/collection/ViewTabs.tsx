import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { ViewDef } from '@/shared/model'
import { draggedId, endDrag, registerTouchDrop, reorder, startDrag, touchDragProps } from '../dnd'
import { cx } from '../primitives'
import { ViewIcon } from './ViewIcon'

const DRAG_KIND = 'view'
type Side = 'before' | 'after'
const sideOf = (el: Element, x: number): Side => { const r = el.getBoundingClientRect(); return x - r.left < r.width / 2 ? 'before' : 'after' }

/** The views of a collection. Their order is everyone's, and the first is the one a newcomer sees. */
export function ViewTabs({ views, current, movable, onPick, onRename, onRemove, onReorder }: {
  views: ViewDef[], current: string | undefined, movable: boolean,
  onPick: (id: string) => void, onRename: (v: ViewDef) => void, onRemove: (id: string) => void, onReorder: (views: ViewDef[]) => void,
}) {
  const [over, setOver] = useState<{ id: string, side: Side } | null>(null)
  const drop = (dragged: string, target: string, side: Side) => {
    const next = reorder(views, dragged, target, side)
    if (next.some((v, i) => v !== views[i])) onReorder(next)
  }
  // Registered anew on every render: it drops into the views as they are now.
  useEffect(() => movable ? registerTouchDrop(DRAG_KIND, {
    zone: (el, x) => sideOf(el, x),
    over: (target, zone) => setOver(target && zone ? { id: target, side: zone as Side } : null),
    drop: (dragged, target, zone) => drop(dragged, target, zone as Side),
  }) : undefined)
  const step = (id: string, by: -1 | 1) => {
    const target = views[views.findIndex(v => v.id === id) + by]
    if (target) drop(id, target.id, by < 0 ? 'before' : 'after')
  }
  const drag = (id: string) => ({ draggable: true, onDragStart: (e: React.DragEvent) => startDrag(e, DRAG_KIND, id, e.currentTarget.closest('[data-drop-id]')), onDragEnd: () => { endDrag(); setOver(null) } })
  const canMove = movable && views.length > 1

  return views.map(v => {
    const active = v.id === current
    return (
      <div key={v.id} tabIndex={0} data-drop-kind={DRAG_KIND} data-drop-id={v.id} aria-current={active || undefined}
        title={canMove ? '拖动调整顺序，或按 Alt+←/→' : undefined}
        className={cx('group flex items-center h-9 px-2 -mb-px border-b-2 text-[13.5px] cursor-pointer outline-none focus-visible:bg-sunken', active ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink',
          canMove && 'pointer-coarse:select-none',
          over?.id === v.id && (over.side === 'before' ? 'shadow-[inset_2px_0_0_var(--myo-accent)]' : 'shadow-[inset_-2px_0_0_var(--myo-accent)]'))}
        onClick={() => onPick(v.id)}
        onKeyDown={e => {
          // Keys in the name box are the box's: Option with an arrow moves by words there.
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(v.id) }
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
        // The current tab holds the name box, where a draggable ancestor keeps some browsers from placing the caret or
        // selecting: there only the icon drags.
        {...(canMove && !active ? { ...drag(v.id), ...touchDragProps(DRAG_KIND, v.id) } : {})}>
        {active && canMove
          ? <span {...drag(v.id)} {...touchDragProps(DRAG_KIND, v.id)} className="inline-flex py-2 cursor-grab active:cursor-grabbing"><ViewIcon type={v.type} className="mr-1.5" /></span>
          : <ViewIcon type={v.type} className="mr-1.5" />}
        {active ? <input value={v.name} onChange={e => onRename({ ...v, name: e.target.value })} className="bg-transparent outline-none w-[6em]" /> : v.name}
        {views.length > 1 && active && <button onClick={e => { e.stopPropagation(); onRemove(v.id) }} className="ml-1 text-muted hover:text-danger opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100"><X size={12} /></button>}
      </div>
    )
  })
}
