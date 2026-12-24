import { useState } from 'react'
import { EyeOff, GripVertical, Plus } from 'lucide-react'
import { PROP_TYPE_LABEL, type CollectionSchema } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { PropEditor } from '../props/PropEditor'
import { patchCollection } from '../../api'
import { draggedId, endDrag, reorder, startDrag } from '../dnd'
import { cx } from '../primitives'
import { NewPropertyMenu, PropIcon, PropertyMenu, addProperty, type CollectionHost } from '../props/PropertyMenu'

const DRAG_KIND = 'property'

export function PropertyPanel({ draft, collection }: { draft: Draft, collection: { id: string, title: string, schema: CollectionSchema | null } }) {
  const [, force] = useState(0)
  const [showEmpty, setShowEmpty] = useState(false)
  const [over, setOver] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  const [error, setError] = useState('')
  // Which props were empty when the page opened; fixed per mount so a field doesn't vanish while you clear it.
  const [initiallyEmpty] = useState(() => new Set((collection.schema?.properties ?? []).filter(d => isEmpty((draft.draft.props ?? {})[d.id])).map(d => d.id)))
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const props = draft.draft.props ?? {}
  const all = collection.schema?.properties ?? []
  // Schema changes are saved on the collection; this panel shows them at once and rolls back if the save fails.
  const host: CollectionHost = {
    id: collection.id,
    schema: collection.schema ?? { properties: [] },
    // The server checks full access on the collection itself; this page's level is the usual stand-in.
    canEditSchema: (draft.data?.access ?? 0) >= 3,
    update: fn => {
      const before = collection.schema
      collection.schema = fn({ schema: before ?? { properties: [] }, views: [] }).schema ?? before
      force(n => n + 1)
      patchCollection(collection.id, fn).then(() => setError(''), e => {
        collection.schema = before
        force(n => n + 1)
        setError(e instanceof Error ? e.message : '属性保存失败')
      })
    },
    flush: () => draft.save(),
    reload: () => draft.reload(),
  }
  // A property just added shows even while empty.
  const defs = showEmpty ? all : all.filter(d => !initiallyEmpty.has(d.id) || d.id === menuFor)
  if (!all.length && !host.canEditSchema) return null
  const hidden = all.length - defs.length

  // Dragging a property name reorders the collection's schema: every member's panel follows.
  // Table columns keep their own per-view order.
  const drop = async () => {
    const dragged = draggedId(DRAG_KIND)
    const target = over
    setOver(null)
    if (!dragged || !target || dragged === target.id || !collection.schema) return
    const before = collection.schema
    const ids = reorder(before.properties, dragged, target.id, target.side).map(p => p.id)
    collection.schema = { ...before, properties: ids.map(id => before.properties.find(p => p.id === id)!) }
    force(n => n + 1)
    try {
      await patchCollection(collection.id, ({ schema }) => ({
        // Re-applied to the latest schema, so properties added meanwhile elsewhere are kept (at the end).
        schema: { ...schema, properties: [...schema.properties].sort((a, b) => rank(ids, a.id) - rank(ids, b.id)) },
      }))
      setError('')
    } catch (e) {
      collection.schema = before
      force(n => n + 1)
      setError(e instanceof Error ? e.message : '排序保存失败')
    }
  }
  return (
    <div className="mb-10 grid grid-cols-[6.5rem_1fr] sm:grid-cols-[9rem_1fr] gap-x-3 gap-y-0.5 text-[14px] border-y border-line py-3">
      {defs.map(def => (
        <div key={def.id} className="contents">
          <div className={cx('group/prop relative flex items-start gap-1 py-1 text-muted min-w-0 rounded',
              over?.id === def.id && (over.side === 'before' ? 'shadow-[inset_0_2px_0_var(--myo-accent)]' : 'shadow-[inset_0_-2px_0_var(--myo-accent)]'))}
            title={`${def.name} · ${PROP_TYPE_LABEL[def.type]}${def.internal ? ' · 内部' : ''}`}
            onDragOver={e => {
              const dragged = draggedId(DRAG_KIND)
              if (!dragged || dragged === def.id) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              const side = e.clientY - r.top < r.height / 2 ? 'before' : 'after'
              if (over?.id !== def.id || over.side !== side) setOver({ id: def.id, side })
            }}
            onDrop={e => { e.preventDefault(); void drop() }}>
            <span draggable title="拖动排序" onDragStart={e => startDrag(e, DRAG_KIND, def.id, e.currentTarget.parentElement)} onDragEnd={() => { endDrag(); setOver(null) }}
              className="absolute -left-5 top-1.5 cursor-grab active:cursor-grabbing opacity-0 group-hover/prop:opacity-100 pointer-coarse:hidden">
              <GripVertical size={14} />
            </span>
            <button onClick={() => setMenuFor(def.id)} className="flex items-start gap-1.5 min-w-0 text-left hover:text-ink">
              <PropIcon type={def.type} size={13} className="mt-[3px]" />
              <span className="truncate">{def.name}</span>
              {def.internal && <EyeOff size={11} className="mt-1.5 shrink-0" />}
            </button>
            <PropertyMenu open={menuFor === def.id} onClose={() => setMenuFor(m => m === def.id ? null : m)} host={host} propId={def.id} onOpenProperty={setMenuFor} />
          </div>
          <div className="py-0.5 min-h-8 flex items-center min-w-0">
            <PropEditor def={def} value={props[def.id]} collectionId={collection.id} preview onSchemaChange={() => force(n => n + 1)} canEditSchema={host.canEditSchema}
              onChange={v => draft.update('props', { ...(draft.draft.props ?? {}), [def.id]: v })} />
          </div>
        </div>
      ))}
      {error && <div className="col-span-2 text-xs text-danger">{error}</div>}
      {host.canEditSchema && (
        <div className="col-span-2 relative">
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 py-1 text-[13px] text-muted hover:text-ink"><Plus size={13} /> 添加属性</button>
          <NewPropertyMenu open={adding} onClose={() => setAdding(false)} onPick={type => setMenuFor(addProperty(host, type))} />
        </div>
      )}
      {(hidden > 0 || showEmpty) && (
        <button onClick={() => setShowEmpty(v => !v)} className="col-span-2 text-left text-[13px] text-muted hover:text-ink py-1">
          {showEmpty ? '收起空属性' : `显示 ${hidden} 个空属性`}
        </button>
      )}
    </div>
  )
}

const rank = (ids: string[], id: string) => { const i = ids.indexOf(id); return i < 0 ? ids.length : i }

function isEmpty(v: unknown) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
}
