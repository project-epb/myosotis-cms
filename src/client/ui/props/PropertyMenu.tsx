import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown, ArrowLeftToLine, ArrowRightToLine, ArrowUp, ArrowUpDown, ArrowUpRight, Calendar, Check, ChevronLeft, ChevronRight,
  CircleChevronDown, Copy, EyeOff, Filter, GripVertical, Hash, Link2, ListChecks, Paperclip, Plus, Repeat2, Settings2, SquareCheck,
  TextAlignStart, Trash2, Type, type LucideIcon,
} from 'lucide-react'
import { api, newId } from '../../api'
import { isUnsent } from '../../newPageRules'
import { newPage } from '../../newPages'
import { useCollections } from '../../store'
import { OPTION_COLORS, PROP_TYPE_LABEL, SYS, SYSTEM_FIELDS, SYS_IMAGES, type CollectionSchema, type PropertyDef, type PropType, type SelectOption, type ViewDef } from '@/shared/model'
import { draggedId, endDrag, reorder, startDrag } from '../dnd'
import { newFilter } from '../collection/ViewToolbar'
import { Button, OptionChip, Popover, Spinner, cx } from '../primitives'

export const PROP_TYPE_ICON: Record<PropType, LucideIcon> = {
  text: TextAlignStart, number: Hash, checkbox: SquareCheck, date: Calendar, url: Link2,
  select: CircleChevronDown, multi_select: ListChecks, files: Paperclip, relation: ArrowUpRight,
}
export const TITLE_ICON = Type

export function PropIcon({ type, size = 14, className }: { type: PropType | 'title', size?: number, className?: string }) {
  const Icon = type === 'title' ? TITLE_ICON : PROP_TYPE_ICON[type]
  return <Icon size={size} className={cx('shrink-0', className)} />
}

/** A collection's schema and views, as whoever shows the menu can read and write them. */
export interface CollectionHost {
  id: string
  schema: CollectionSchema
  /** Changes properties' names, types, options, order. Without it the menu offers view actions only. */
  canEditSchema: boolean
  /** Applies a change to the latest schema and views and saves it. */
  update: (fn: (c: { schema: CollectionSchema, views: ViewDef[] }) => { schema?: CollectionSchema, views?: ViewDef[] }) => void
  /** Sends edits still waiting to be saved (before the server changes the schema itself). */
  flush: () => Promise<void>
  /** Rereads the collection after the server changed it (a type conversion). */
  reload: () => Promise<void>
}

/** The table a menu was opened from: its view actions. */
export interface ViewHost {
  view: ViewDef
  onChange: (v: ViewDef) => void
  /** Opens the view's filter panel (after the menu added a filter). */
  openFilters?: () => void
}

export function uniqueName(schema: CollectionSchema, base: string) {
  const names = new Set(schema.properties.map(p => p.name))
  if (!names.has(base)) return base
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
}

/** A new property, put into `view` (when given) after `after`, before `before`, or at the end. Returns its id. */
export function addProperty(host: CollectionHost, type: PropType, place: { view?: ViewDef, after?: string, before?: string } = {}) {
  const def: PropertyDef = { id: newId('p_'), name: uniqueName(host.schema, PROP_TYPE_LABEL[type]), type, ...(type === 'select' || type === 'multi_select' ? { options: [] } : {}) }
  host.update(({ schema, views }) => ({
    schema: { properties: insertAt(schema.properties, def, place.after, place.before) },
    ...(place.view ? { views: views.map(v => v.id === place.view!.id ? { ...v, columns: insertAt(v.columns, def.id, place.after, place.before) } : v) } : {}),
  }))
  return def.id
}

function insertAt<T>(list: T[], item: T, after?: string, before?: string) {
  const key = (x: T) => typeof x === 'string' ? x : (x as { id: string }).id
  const i = after ? list.findIndex(x => key(x) === after) + 1 : before ? list.findIndex(x => key(x) === before) : -1
  return i < 0 || i > list.length ? [...list, item] : [...list.slice(0, i), item, ...list.slice(i)]
}

const setProp = (host: CollectionHost, id: string, patch: (p: PropertyDef) => PropertyDef) =>
  host.update(({ schema }) => ({ schema: { properties: schema.properties.map(p => p.id === id ? patch(p) : p) } }))

type Pane = 'main' | 'type' | 'sort' | 'options' | 'relation' | 'delete' | { convert: PropType, changed: number, cleared: number } | { running: string }

/**
 * Notion-style property menu, portaled (tables clip). Rendered inside the element it opens from. `propId` may
 * be SYS.title or a system field's: those columns offer view actions only.
 */
export function PropertyMenu({ open, onClose, host, propId, view, onOpenProperty }: {
  open: boolean
  onClose: () => void
  host: CollectionHost
  propId: string
  view?: ViewHost
  /** After inserting or duplicating: open the new property's menu. */
  onOpenProperty?: (id: string) => void
}) {
  const [pane, setPane] = useState<Pane>('main')
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setPane('main'); setError('') } }, [open])
  const isTitle = propId === SYS.title
  const system = SYSTEM_FIELDS.find(f => f.id === propId)
  const def = isTitle ? undefined : system ?? host.schema.properties.find(p => p.id === propId)
  if (!isTitle && !def) return null
  const edit = host.canEditSchema && !!def && !system
  const busy = typeof pane === 'object' && 'running' in pane
  const close = () => { if (!busy) onClose() }

  const back = (title: string) => (
    <button onClick={() => setPane('main')} className="w-full flex items-center gap-1 px-2 py-1.5 text-[13px] text-muted hover:text-ink">
      <ChevronLeft size={14} /> {title}
    </button>
  )

  const chooseType = async (to: PropType) => {
    if (!def || to === def.type) { setPane('main'); return }
    setError('')
    if (isUnsent(newPage(host.id))) { setError('这个集合提交到服务器之后才能换类型。现在可以新建一个属性。'); return }
    try {
      await host.flush()
      const p = await api<{ changed: number, cleared: number }>(`/api/collections/${host.id}/properties/${def.id}/convert`, { body: { type: to, preview: true } })
      if (p.changed) setPane({ convert: to, ...p })
      else await convert(to)
    } catch (e) { setError(e instanceof Error ? e.message : '读取失败') }
  }
  const convert = async (to: PropType) => {
    if (!def) return
    setError('')
    setPane({ running: '修改属性类型…' })
    try {
      const { from, ids } = await api<{ from: PropertyDef, ids: string[] }>(`/api/collections/${host.id}/properties/${def.id}/convert`, { body: { type: to } })
      for (let i = 0; i < ids.length; i += 50) {
        setPane({ running: `转换已有的值 ${Math.min(i + 50, ids.length)}/${ids.length}` })
        await api(`/api/collections/${host.id}/properties/${def.id}/convert-values`, { body: { from, ids: ids.slice(i, i + 50) } })
      }
      await host.reload()
      setPane('main')
    } catch (e) {
      setError(e instanceof Error ? e.message : '修改失败')
      setPane('main')
    }
  }

  const insert = (side: 'left' | 'right') => {
    if (!def || !view) return
    const id = addProperty(host, 'text', { view: view.view, ...(side === 'left' ? { before: def.id } : { after: def.id }) })
    onClose()
    onOpenProperty?.(id)
  }
  const duplicate = () => {
    if (!def) return
    const copy: PropertyDef = { ...def, id: newId('p_'), name: uniqueName(host.schema, `${def.name} 副本`) }
    host.update(({ schema, views }) => ({
      schema: { properties: insertAt(schema.properties, copy, def.id) },
      ...(view ? { views: views.map(v => v.id === view.view.id ? { ...v, columns: insertAt(v.columns, copy.id, def.id) } : v) } : {}),
    }))
    onClose()
    onOpenProperty?.(copy.id)
  }
  const remove = () => {
    if (!def) return
    host.update(({ schema, views }) => ({
      schema: { properties: schema.properties.filter(p => p.id !== def.id) },
      views: views.map(v => ({ ...v, columns: v.columns.filter(c => c !== def.id), filters: v.filters.filter(f => f.property !== def.id), sorts: v.sorts.filter(s => s.property !== def.id), ...(v.group === def.id ? { group: undefined } : {}) })),
    }))
    onClose()
  }

  const sortDir = view?.view.sorts.find(s => s.property === propId)?.direction
  const sortBy = (direction: 'asc' | 'desc' | null) => {
    if (!view) return
    view.onChange({ ...view.view, sorts: direction ? [{ property: propId, direction }] : [] })
    onClose()
  }
  const addFilter = () => {
    if (!view) return
    view.onChange({ ...view.view, filters: [...view.view.filters, newFilter(propId, def)] })
    onClose()
    view.openFilters?.()
  }
  const hide = () => {
    if (!view) return
    view.onChange({ ...view.view, columns: view.view.columns.filter(c => c !== propId) })
    onClose()
  }

  let body: ReactNode
  if (typeof pane === 'object' && 'running' in pane) {
    body = <p className="flex items-center gap-2 px-2 py-3 text-sm text-ink-soft"><Spinner /> {pane.running}</p>
  } else if (typeof pane === 'object') {
    body = <>
      {back('更改类型')}
      <p className="px-2 pb-2 text-[13px] leading-5 text-ink-soft">
        改为{PROP_TYPE_LABEL[pane.convert]}会改动 {pane.changed} 个页面的值{pane.cleared ? `，其中 ${pane.cleared} 个无法转换，会被清空` : ''}。旧值留在各页面的历史里。
      </p>
      <div className="flex justify-end gap-2 px-2 pb-1">
        <Button size="sm" variant="outline" onClick={() => setPane('type')}>取消</Button>
        <Button size="sm" variant="solid" onClick={() => void convert(pane.convert)}>修改</Button>
      </div>
    </>
  } else if (pane === 'type' && def) {
    body = <>
      {back('更改类型')}
      {(Object.keys(PROP_TYPE_LABEL) as PropType[]).map(t => (
        <Item key={t} icon={<PropIcon type={t} />} onClick={() => void chooseType(t)} trail={t === def.type ? <Check size={14} className="text-accent" /> : undefined}>{PROP_TYPE_LABEL[t]}</Item>
      ))}
    </>
  } else if (pane === 'sort') {
    body = <>
      {back('排序')}
      <Item icon={<ArrowUp size={14} />} onClick={() => sortBy('asc')} trail={sortDir === 'asc' ? <Check size={14} className="text-accent" /> : undefined}>升序</Item>
      <Item icon={<ArrowDown size={14} />} onClick={() => sortBy('desc')} trail={sortDir === 'desc' ? <Check size={14} className="text-accent" /> : undefined}>降序</Item>
      {sortDir && <Item icon={<ArrowUpDown size={14} />} onClick={() => sortBy(null)}>取消排序</Item>}
    </>
  } else if (pane === 'options' && def) {
    body = <>{back('编辑选项')}<OptionsEditor def={def} onChange={options => setProp(host, def.id, p => ({ ...p, options }))} /></>
  } else if (pane === 'relation' && def) {
    body = <>{back('关联设置')}<RelationSettings def={def} collectionId={host.id} onChange={patch => setProp(host, def.id, p => ({ ...p, ...patch }))} /></>
  } else if (pane === 'delete' && def) {
    body = <>
      {back('删除属性')}
      <p className="px-2 pb-2 text-[13px] leading-5 text-ink-soft">删除「{def.name}」？各页面上它的值不再显示，旧版本的历史里仍保留原值。</p>
      <div className="flex justify-end gap-2 px-2 pb-1">
        <Button size="sm" variant="outline" onClick={() => setPane('main')}>取消</Button>
        <Button size="sm" variant="danger" onClick={remove}>删除</Button>
      </div>
    </>
  } else {
    body = <>
      <div className="flex items-start gap-1.5 p-1">
        <span className="size-8 shrink-0 inline-flex items-center justify-center rounded-md border border-line text-muted"><PropIcon type={def?.type ?? 'title'} /></span>
        {edit
          ? <NameInput value={def!.name} taken={name => host.schema.properties.some(p => p.id !== def!.id && p.name === name)} onCommit={name => setProp(host, def!.id, p => ({ ...p, name }))} onDone={close} />
          : <span className="px-1 text-sm leading-8 truncate">{def?.name ?? '标题'}</span>}
      </div>
      {edit && <>
        <Item icon={<Repeat2 size={14} />} onClick={() => setPane('type')} trail={<><span className="text-xs text-muted">{PROP_TYPE_LABEL[def!.type]}</span><ChevronRight size={14} /></>}>更改类型</Item>
        {(def!.type === 'select' || def!.type === 'multi_select') && <Item icon={<Settings2 size={14} />} onClick={() => setPane('options')} trail={<ChevronRight size={14} />}>编辑选项</Item>}
        {def!.type === 'relation' && <Item icon={<Settings2 size={14} />} onClick={() => setPane('relation')} trail={<ChevronRight size={14} />}>关联设置</Item>}
      </>}
      {view && <>
        <Sep />
        {(!system || propId === SYS_IMAGES) && <Item icon={<Filter size={14} />} onClick={addFilter}>筛选</Item>}
        <Item icon={<ArrowUpDown size={14} />} onClick={() => setPane('sort')} trail={<ChevronRight size={14} />}>排序</Item>
        {!isTitle && <Item icon={<EyeOff size={14} />} onClick={hide}>隐藏</Item>}
      </>}
      {edit && <>
        <Sep />
        {view && <Item icon={<ArrowLeftToLine size={14} />} onClick={() => insert('left')}>在左侧插入</Item>}
        {view && <Item icon={<ArrowRightToLine size={14} />} onClick={() => insert('right')}>在右侧插入</Item>}
        <Item icon={<Copy size={14} />} onClick={duplicate}>创建属性副本</Item>
        <Item icon={<Trash2 size={14} />} onClick={() => setPane('delete')} danger>删除属性</Item>
      </>}
    </>
  }

  return (
    <Popover open={open} onClose={close} className="w-64 p-1 text-sm">
      {body}
      {error && <p className="px-2 py-1 text-xs text-danger">{error}</p>}
    </Popover>
  )
}

/** `taken`: another property has this name. It is never committed; closing the menu on it keeps the old name. */
function NameInput({ value, taken, onCommit, onDone }: { value: string, taken: (name: string) => boolean, onCommit: (name: string) => void, onDone: () => void }) {
  const [name, setName] = useState(value)
  useEffect(() => setName(value), [value])
  const clash = taken(name.trim())
  const commit = () => { const n = name.trim(); if (clash) return; if (n && n !== value) onCommit(n); else setName(value) }
  // Closing the menu (a click outside) removes the input without a blur: commit what was typed then too.
  const latest = useRef(commit)
  latest.current = commit
  useEffect(() => () => latest.current(), [])
  // The portaled popover is hidden until placed, and a hidden input takes no focus: focus a frame later.
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { const f = requestAnimationFrame(() => { ref.current?.focus(); ref.current?.select() }); return () => cancelAnimationFrame(f) }, [])
  return (
    <div className="flex-1 min-w-0">
      <input ref={ref} value={name} onChange={e => setName(e.target.value)} onBlur={commit} aria-invalid={clash}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (clash) return; commit(); onDone() } }}
        className={cx('w-full h-8 rounded-md bg-sunken px-2 text-sm outline-none focus:ring-1', clash ? 'ring-1 ring-danger focus:ring-danger' : 'focus:ring-accent/40')} />
      {clash && <p className="px-1 pt-1 text-xs text-danger">已有同名属性</p>}
    </div>
  )
}

export function Item({ icon, children, onClick, trail, danger }: { icon: ReactNode, children: ReactNode, onClick: () => void, trail?: ReactNode, danger?: boolean }) {
  return (
    <button onClick={onClick} className={cx('w-full flex items-center gap-2 px-2 py-1.5 rounded text-left hover:bg-sunken', danger && 'text-danger')}>
      <span className={cx('w-4 inline-flex justify-center', !danger && 'text-muted')}>{icon}</span>
      <span className="flex-1 min-w-0 truncate">{children}</span>
      {trail && <span className="inline-flex items-center gap-1 text-muted">{trail}</span>}
    </button>
  )
}

const Sep = () => <div className="my-1 border-t border-line" />

/** Rename, recolour, reorder, delete and add a select property's options. */
function OptionsEditor({ def, onChange }: { def: PropertyDef, onChange: (options: SelectOption[]) => void }) {
  const options = def.options ?? []
  const [adding, setAdding] = useState('')
  const [over, setOver] = useState<{ id: string, side: 'before' | 'after' } | null>(null)
  const add = () => {
    const name = adding.trim()
    if (!name || options.some(o => o.name === name)) return
    onChange([...options, { id: newId('o_'), name, color: OPTION_COLORS[options.length % OPTION_COLORS.length] }])
    setAdding('')
  }
  return (
    <div className="space-y-0.5">
      {options.map(o => (
        <div key={o.id}
          className={cx('flex items-center gap-1 px-1 rounded', over?.id === o.id && (over.side === 'before' ? 'shadow-[inset_0_2px_0_var(--myo-accent)]' : 'shadow-[inset_0_-2px_0_var(--myo-accent)]'))}
          onDragOver={e => {
            const dragged = draggedId('option')
            if (!dragged || dragged === o.id) return
            e.preventDefault()
            const r = e.currentTarget.getBoundingClientRect()
            setOver({ id: o.id, side: e.clientY - r.top < r.height / 2 ? 'before' : 'after' })
          }}
          onDrop={e => {
            e.preventDefault()
            const dragged = draggedId('option')
            if (dragged && over) onChange(reorder(options, dragged, over.id, over.side))
            setOver(null)
          }}>
          <span draggable onDragStart={e => startDrag(e, 'option', o.id, e.currentTarget.parentElement)} onDragEnd={() => { endDrag(); setOver(null) }}
            className="text-muted cursor-grab active:cursor-grabbing"><GripVertical size={13} /></span>
          <OptionFields option={o} onChange={next => onChange(options.map(x => x.id === o.id ? next : x))} onRemove={() => onChange(options.filter(x => x.id !== o.id))} />
        </div>
      ))}
      <div className="flex items-center gap-1 px-1 pt-1">
        <Plus size={13} className="text-muted shrink-0 ml-0.5" />
        <input value={adding} onChange={e => setAdding(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }}
          placeholder="新增选项，回车添加" className="flex-1 min-w-0 h-7 rounded bg-sunken px-2 text-[13px] outline-none" />
      </div>
    </div>
  )
}

/** One option's name, colour and delete (with a confirmation), used by the options editor and the cell dropdown. */
export function OptionFields({ option, onChange, onRemove }: { option: SelectOption, onChange: (o: SelectOption) => void, onRemove: () => void }) {
  const [name, setName] = useState(option.name)
  const [colors, setColors] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => setName(option.name), [option.name])
  const commit = () => { const n = name.trim(); if (n && n !== option.name) onChange({ ...option, name: n }); else setName(option.name) }
  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-1">
        <button title="颜色" onClick={() => setColors(v => !v)} className={cx('size-5 shrink-0 rounded', `opt-${option.color}`)} />
        <input value={name} onChange={e => setName(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit() } }}
          className="flex-1 min-w-0 h-7 rounded bg-transparent hover:bg-sunken focus:bg-sunken px-1.5 text-[13px] outline-none" />
        <button title="删除选项" onClick={() => setConfirm(v => !v)} className="text-muted hover:text-danger shrink-0 p-1"><Trash2 size={13} /></button>
      </div>
      {colors && (
        <div className="flex flex-wrap gap-1 py-1 pl-6">
          {OPTION_COLORS.map(c => (
            <button key={c} title={c} onClick={() => { onChange({ ...option, color: c }); setColors(false) }}
              className={cx('size-5 rounded', `opt-${c}`, option.color === c && 'ring-1 ring-accent')} />
          ))}
        </div>
      )}
      {confirm && (
        <div className="flex items-center gap-2 py-1 pl-6 text-xs text-ink-soft">
          <span className="flex-1">删除后，选了它的页面上这个值变为空</span>
          <Button size="sm" variant="danger" onClick={onRemove}>删除</Button>
        </div>
      )}
    </div>
  )
}

function RelationSettings({ def, collectionId, onChange }: { def: PropertyDef, collectionId: string, onChange: (patch: Partial<PropertyDef>) => void }) {
  const collections = useCollections(true)
  return (
    <div className="px-2 pb-1 space-y-2 text-[13px]">
      <select value={def.target ?? ''} onChange={e => onChange({ target: e.target.value || undefined })} className="w-full h-8 rounded bg-sunken px-2 outline-none">
        <option value="">选择目标集合…</option>
        {collections.map(c => <option key={c.id} value={c.id}>{c.title || '未命名'}{c.id === collectionId ? '（本集合）' : ''}</option>)}
      </select>
      <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!def.multiple} onChange={e => onChange({ multiple: e.target.checked })} className="accent-[var(--myo-accent)]" /> 允许多个</label>
    </div>
  )
}

/** Type picker for a new property (the table header's +, 添加属性). */
export function NewPropertyMenu({ open, onClose, onPick }: { open: boolean, onClose: () => void, onPick: (type: PropType) => void }) {
  return (
    <Popover open={open} onClose={onClose} className="w-56 p-1 text-sm">
      <div className="px-2 py-1 text-xs text-muted">新属性的类型</div>
      {(Object.keys(PROP_TYPE_LABEL) as PropType[]).map(t => (
        <Item key={t} icon={<PropIcon type={t} />} onClick={() => { onClose(); onPick(t) }}>{PROP_TYPE_LABEL[t]}</Item>
      ))}
    </Popover>
  )
}
