import { useState } from 'react'
import { Eye, EyeOff, GripVertical, Lock, LockOpen, Plus } from 'lucide-react'
import { PROP_TYPE_LABEL, type ViewDef } from '@/shared/model'
import { draggedId, endDrag, reorder, startDrag } from '../dnd'
import { Button, Modal, cx } from '../primitives'
import { NewPropertyMenu, PropIcon, PropertyMenu, addProperty, type CollectionHost } from '../props/PropertyMenu'

const DRAG_KIND = 'schema-property'

/**
 * The toolbar's 属性: every property of the collection, in schema order (the order of members' property panels).
 * A row opens the property menu; the eye shows or hides it in the current view; the lock marks it internal.
 */
export function SchemaEditor({ open, onClose, host, view, onViewChange }: {
  open: boolean
  onClose: () => void
  host: CollectionHost
  view?: ViewDef
  onViewChange?: (v: ViewDef) => void
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [over, setOver] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  const props = host.schema.properties
  const edit = host.canEditSchema

  const drop = () => {
    const dragged = draggedId(DRAG_KIND)
    const target = over
    setOver(null)
    if (!dragged || !target || dragged === target.id) return
    host.update(({ schema }) => ({ schema: { properties: reorder(schema.properties, dragged, target.id, target.side) } }))
  }

  return (
    <Modal open={open} onClose={onClose} title="属性">
      <div className="px-3 pb-4 max-h-[65vh] overflow-y-auto scroll-thin text-sm">
        <p className="px-2 text-[12.5px] text-muted mb-2">点属性修改名称、类型和选项。拖动调整顺序（页面上属性的顺序）；眼睛切换在当前视图中显示；锁标记内部属性，不通过 CMS API 输出。</p>
        {props.map(p => {
          const shown = view?.columns.includes(p.id)
          return (
            <div key={p.id}
              className={cx('group flex items-center gap-1.5 px-1 rounded hover:bg-sunken', over?.id === p.id && (over.side === 'before' ? 'shadow-[inset_0_2px_0_var(--myo-accent)]' : 'shadow-[inset_0_-2px_0_var(--myo-accent)]'))}
              onDragOver={edit ? e => {
                const dragged = draggedId(DRAG_KIND)
                if (!dragged || dragged === p.id) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                const side = e.clientY - r.top < r.height / 2 ? 'before' : 'after'
                if (over?.id !== p.id || over.side !== side) setOver({ id: p.id, side })
              } : undefined}
              onDrop={edit ? e => { e.preventDefault(); drop() } : undefined}>
              {edit && (
                <span draggable title="拖动排序" onDragStart={e => startDrag(e, DRAG_KIND, p.id, e.currentTarget.parentElement)} onDragEnd={() => { endDrag(); setOver(null) }}
                  className="text-muted cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100"><GripVertical size={14} /></span>
              )}
              <button onClick={() => setMenuFor(p.id)} className="flex-1 min-w-0 flex items-center gap-2 h-8 text-left">
                <PropIcon type={p.type} className="text-muted" />
                <span className="truncate">{p.name}</span>
                <span className="text-xs text-muted shrink-0">{PROP_TYPE_LABEL[p.type]}</span>
              </button>
              <PropertyMenu open={menuFor === p.id} onClose={() => setMenuFor(m => m === p.id ? null : m)} host={host} propId={p.id} onOpenProperty={setMenuFor} />
              {edit && (
                <button title={p.internal ? '内部属性（不通过 CMS API 输出）' : '公开属性'} onClick={() => host.update(({ schema }) => ({ schema: { properties: schema.properties.map(x => x.id === p.id ? { ...x, internal: !x.internal } : x) } }))}
                  className={cx('size-7 inline-flex items-center justify-center rounded hover:bg-surface', p.internal ? 'text-[#c58a3a]' : 'text-muted')}>
                  {p.internal ? <Lock size={14} /> : <LockOpen size={14} />}
                </button>
              )}
              {view && onViewChange && (
                <button title={shown ? '在当前视图中隐藏' : '在当前视图中显示'} onClick={() => onViewChange({ ...view, columns: shown ? view.columns.filter(c => c !== p.id) : [...view.columns, p.id] })}
                  className={cx('size-7 inline-flex items-center justify-center rounded hover:bg-surface', shown ? 'text-ink-soft' : 'text-muted/60')}>
                  {shown ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              )}
            </div>
          )
        })}
        {!props.length && <p className="px-2 py-2 text-muted">还没有属性</p>}
        {edit && (
          <div className="mt-2">
            <Button size="sm" onClick={() => setAdding(true)}><Plus size={14} /> 添加属性</Button>
            <NewPropertyMenu open={adding} onClose={() => setAdding(false)} onPick={type => setMenuFor(addProperty(host, type, { view }))} />
          </div>
        )}
      </div>
    </Modal>
  )
}
