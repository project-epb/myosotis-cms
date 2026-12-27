import { Fragment, useEffect, useState } from 'react'
import { ArrowUpDown, ChevronDown, Columns3, Filter, GripVertical, Plus, X, Image, SquareKanban } from 'lucide-react'
import { boardGroup } from '@/shared/board'
import { ANY_OF_OPS, COVER_FROM_BODY, COVER_FROM_PAGE, MAX_FILTER_VALUES, SYS, SYSTEM_FIELDS, SYS_IMAGES, type CollectionSchema, type FilterOp, type PropertyDef, type SelectOption, type ViewDef, type ViewFilter, type ViewSort } from '@/shared/model'
import { draggedId, endDrag, registerTouchDrop, reorder, startDrag, touchDragProps } from '../dnd'
import { Button, OptionChip, Popover, cx } from '../primitives'

const OPS: Record<FilterOp, string> = { is: '是', is_not: '不是', contains: '包含', empty: '为空', not_empty: '不为空', gt: '大于', lt: '小于' }

function opsFor(def: PropertyDef | undefined): FilterOp[] {
  if (!def) return ['contains', 'is', 'is_not', 'empty', 'not_empty']
  // Every page has a number of pictures: it is never empty.
  if (def.id === SYS_IMAGES) return ['is', 'is_not', 'gt', 'lt']
  switch (def.type) {
    case 'number': return ['is', 'gt', 'lt', 'empty', 'not_empty']
    case 'checkbox': return ['is']
    case 'select': case 'multi_select': case 'relation': return ['is', 'is_not', 'empty', 'not_empty']
    case 'files': return ['not_empty', 'empty']
    default: return ['contains', 'is', 'is_not', 'empty', 'not_empty']
  }
}

const hasOptions = (def: PropertyDef | undefined) => def?.type === 'select' || def?.type === 'multi_select'

/** A new filter on a property. With options it starts with none chosen, which filters nothing. */
export function newFilter(property: string, def: PropertyDef | undefined): ViewFilter {
  return { property, op: opsFor(def)[0], value: hasOptions(def) ? [] : def?.type === 'checkbox' ? true : '' }
}

const sel = 'h-7 rounded bg-sunken px-1.5 text-[13px] outline-none'

/** 大于 and 小于 compare with one value; of several the first stays. */
const withOp = (f: ViewFilter, op: FilterOp): ViewFilter =>
  ({ ...f, op, ...((op === 'gt' || op === 'lt') && Array.isArray(f.value) ? { value: f.value[0] ?? '' } : {}) })

export type ToolbarPanel = null | 'filter' | 'sort' | 'cols'

/** `panel`/`onPanel` let the page open a panel (a header menu's 筛选 opens the filters it just added to). */
export function ViewToolbar({ view, schema, onChange, panel, onPanel }: { view: ViewDef, schema: CollectionSchema, onChange: (v: ViewDef) => void, panel?: ToolbarPanel, onPanel?: (p: ToolbarPanel) => void }) {
  const [ownOpen, setOwnOpen] = useState<ToolbarPanel>(null)
  const open = onPanel ? panel ?? null : ownOpen
  const setOpen = onPanel ?? setOwnOpen
  const allProps = [{ id: SYS.title, name: '标题', type: 'text' } as PropertyDef, ...schema.properties]
  const filterable = [...allProps, ...SYSTEM_FIELDS.filter(f => f.id === SYS_IMAGES)]
  const defOf = (id: string) => filterable.find(p => p.id === id)

  const setFilter = (i: number, f: ViewFilter) => onChange({ ...view, filters: view.filters.map((x, j) => j === i ? f : x) })

  return (
    <>
      <div className="relative">
        <Button size="sm" onClick={() => setOpen('filter')} className={cx(view.filters.length > 0 && 'text-accent')}><Filter size={14} /> 筛选{view.filters.length ? ` ${view.filters.length}` : ''}</Button>
        <Popover open={open === 'filter'} onClose={() => setOpen(null)} align="right" className="w-[30rem] p-2">
          {view.filters.map((f, i) => {
            const def = defOf(f.property)
            // Views written by agents may compare in ways not offered here.
            const ops = opsFor(def).includes(f.op) ? opsFor(def) : [...opsFor(def), f.op]
            return (
              <div key={i} className="flex items-start gap-1.5 mb-1.5">
                <select className={cx(sel, 'max-w-36 shrink-0')} value={f.property} onChange={e => setFilter(i, newFilter(e.target.value, defOf(e.target.value)))}>
                  {filterable.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select className={cx(sel, 'shrink-0')} value={f.op} onChange={e => setFilter(i, withOp(f, e.target.value as FilterOp))}>
                  {ops.map(o => <option key={o} value={o}>{OPS[o]}</option>)}
                </select>
                {f.op !== 'empty' && f.op !== 'not_empty' && <FilterValue def={def} op={f.op} value={f.value} onChange={v => setFilter(i, { ...f, value: v })} />}
                <button title="删除这个条件" className="ml-auto h-7 shrink-0 text-muted hover:text-danger" onClick={() => onChange({ ...view, filters: view.filters.filter((_, j) => j !== i) })}><X size={14} /></button>
              </div>
            )
          })}
          <Button size="sm" onClick={() => onChange({ ...view, filters: [...view.filters, newFilter(SYS.title, defOf(SYS.title))] })}><Plus size={13} /> 添加筛选</Button>
        </Popover>
      </div>

      <div className="relative">
        <Button size="sm" onClick={() => setOpen('sort')} className={cx(view.sorts.length > 0 && 'text-accent')}><ArrowUpDown size={14} /> 排序</Button>
        <Popover open={open === 'sort'} onClose={() => setOpen(null)} align="right" className="w-80 p-2">
          <SortList sorts={view.sorts} fields={[...allProps, ...SYSTEM_FIELDS]} onChange={sorts => onChange({ ...view, sorts })} />
          <Button size="sm" onClick={() => onChange({ ...view, sorts: [...view.sorts, { property: SYS.title, direction: 'asc' }] })}><Plus size={13} /> 添加排序</Button>
        </Popover>
      </div>

      <div className="relative">
        <Button size="sm" onClick={() => setOpen('cols')}><Columns3 size={14} /> 显示</Button>
        <Popover open={open === 'cols'} onClose={() => setOpen(null)} align="right" className="w-64 p-1.5 max-h-[60vh] overflow-y-auto scroll-thin">
          {view.type === 'gallery' && (
            <div className="px-2 py-1.5 mb-1 border-b border-line">
              <div className="text-xs text-muted mb-1 flex items-center gap-1"><Image size={12} /> 封面</div>
              <select className={cx(sel, 'w-full')} value={view.cover ?? ''} onChange={e => onChange({ ...view, cover: e.target.value || undefined })}>
                <option value="">无</option>
                <option value={COVER_FROM_BODY}>正文第一张图</option>
                <option value={COVER_FROM_PAGE}>页面封面</option>
                {schema.properties.filter(p => p.type === 'files').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          {view.type === 'board' && (
            <div className="px-2 py-1.5 mb-1 border-b border-line">
              <div className="text-xs text-muted mb-1 flex items-center gap-1"><SquareKanban size={12} /> 分列</div>
              <select className={cx(sel, 'w-full')} value={boardGroup(view, schema)?.id ?? ''} onChange={e => onChange({ ...view, group: e.target.value })}>
                {!boardGroup(view, schema) && <option value="">选择单选属性…</option>}
                {schema.properties.filter(p => p.type === 'select').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
          )}
          {[...schema.properties, ...SYSTEM_FIELDS].map(p => {
            const on = view.columns.includes(p.id)
            return (
              <Fragment key={p.id}>
              {p === SYSTEM_FIELDS[0] && schema.properties.length > 0 && <div className="my-1 border-t border-line" />}
              <label className="flex items-center gap-2 px-2 py-1 rounded hover:bg-sunken text-sm cursor-pointer">
                <input type="checkbox" checked={on} className="accent-[var(--myo-accent)]"
                  onChange={() => onChange({ ...view, columns: on ? view.columns.filter(c => c !== p.id) : [...view.columns, p.id] })} />
                <span className="truncate">{p.name}</span>
              </label>
              </Fragment>
            )
          })}
        </Popover>
      </div>
    </>
  )
}

const SORT_KIND = 'view-sort'
type Side = 'before' | 'after'
const sideOf = (el: Element, y: number): Side => { const r = el.getBoundingClientRect(); return y - r.top < r.height / 2 ? 'before' : 'after' }

/** The sorts of a view, first to last: each one only orders what those above it leave equal. */
function SortList({ sorts, fields, onChange }: { sorts: ViewSort[], fields: PropertyDef[], onChange: (sorts: ViewSort[]) => void }) {
  const [over, setOver] = useState<{ id: string, side: Side } | null>(null)
  // A sort has no id, and two may be on the same property: its place names it.
  const items = sorts.map((sort, i) => ({ id: String(i), sort }))
  const canMove = sorts.length > 1
  const set = (i: number, patch: Partial<ViewSort>) => onChange(sorts.map((x, j) => j === i ? { ...x, ...patch } : x))
  const drop = (dragged: string, target: string, side: Side) => {
    const next = reorder(items, dragged, target, side)
    if (next.some((x, i) => x !== items[i])) onChange(next.map(x => x.sort))
  }
  // Registered anew on every render: it drops into the sorts as they are now.
  useEffect(() => registerTouchDrop(SORT_KIND, {
    zone: (el, _x, y) => sideOf(el, y),
    over: (target, zone) => setOver(target && zone ? { id: target, side: zone as Side } : null),
    drop: (dragged, target, zone) => drop(dragged, target, zone as Side),
  }))
  return items.map(({ id, sort }, i) => {
    const touch = touchDragProps(SORT_KIND, id, () => document.querySelector(`[data-drop-kind="${SORT_KIND}"][data-drop-id="${id}"]`))
    return (
      <div key={id} data-drop-kind={SORT_KIND} data-drop-id={id}
        className={cx('flex items-center gap-1.5 py-[3px]', over?.id === id && (over.side === 'before' ? 'shadow-[inset_0_2px_0_var(--myo-accent)]' : 'shadow-[inset_0_-2px_0_var(--myo-accent)]'))}
        onDragOver={e => {
          const dragged = draggedId(SORT_KIND)
          if (!dragged || dragged === id) return
          e.preventDefault()
          const side = sideOf(e.currentTarget, e.clientY)
          if (over?.id !== id || over.side !== side) setOver({ id, side })
        }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
        onDrop={e => {
          const dragged = draggedId(SORT_KIND)
          if (!dragged) return
          e.preventDefault()
          if (dragged !== id) drop(dragged, id, sideOf(e.currentTarget, e.clientY))
          setOver(null)
        }}>
        {canMove && (
          <button type="button" draggable title="拖动或按 ↑/↓ 调整先后" aria-label={`第 ${i + 1} 条排序，按上下方向键调整先后`} {...touch}
            style={{ ...touch.style, touchAction: 'none' }}
            onDragStart={e => startDrag(e, SORT_KIND, id, e.currentTarget.parentElement)} onDragEnd={() => { endDrag(); setOver(null) }}
            onKeyDown={e => {
              const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
              e.preventDefault()
              if (!items[to]) return
              drop(id, String(to), to < i ? 'before' : 'after')
              // The handle stays with its place; the focus goes along with the sort.
              document.querySelector<HTMLElement>(`[data-drop-kind="${SORT_KIND}"][data-drop-id="${to}"] button`)?.focus()
            }}
            className="h-7 shrink-0 text-muted cursor-grab active:cursor-grabbing select-none"><GripVertical size={14} /></button>
        )}
        {canMove && <span className="shrink-0 text-xs text-muted">{i ? '再按' : '先按'}</span>}
        <select className={cx(sel, 'min-w-0 max-w-40')} value={sort.property} onChange={e => set(i, { property: e.target.value })}>
          {fields.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className={cx(sel, 'shrink-0')} value={sort.direction} onChange={e => set(i, { direction: e.target.value as ViewSort['direction'] })}>
          <option value="asc">升序</option><option value="desc">降序</option>
        </select>
        <button title="删除这条排序" className="ml-auto h-7 shrink-0 text-muted hover:text-danger" onClick={() => onChange(sorts.filter((_, j) => j !== i))}><X size={14} /></button>
      </div>
    )
  })
}

function FilterValue({ def, op, value, onChange }: { def: PropertyDef | undefined, op: FilterOp, value: unknown, onChange: (v: unknown) => void }) {
  if (def?.type === 'checkbox') {
    return <select className={sel} value={value === true ? '1' : '0'} onChange={e => onChange(e.target.value === '1')}><option value="1">已勾选</option><option value="0">未勾选</option></select>
  }
  if (hasOptions(def) && op !== 'contains') return <OptionValues op={op} options={def?.options ?? []} value={value} onChange={onChange} />
  return <InputValues number={def?.type === 'number'} op={op} value={value} onChange={onChange} />
}

/** One value goes into the view bare, several as a list. */
const stored = (values: unknown[], none: unknown) => values.length > 1 ? values : values[0] ?? none

/** How many characters of option names fit in the button, a Chinese one counting as two. */
const NAMES_WIDTH = 26
const widthOf = (s: string) => [...s].reduce((n, c) => n + (c > '\u00ff' ? 2 : 1), 0)

function OptionValues({ options, op, value, onChange }: { options: SelectOption[], op: FilterOp, value: unknown, onChange: (v: unknown) => void }) {
  const [open, setOpen] = useState(false)
  const chosen = (Array.isArray(value) ? value : [value]).map(v => String(v ?? ''))
  // The empty string stands for members without a value: views saved before several could be chosen have it, and agents write it.
  const offered = [...(chosen.includes('') ? [{ id: '', name: '未设置', color: 'gray' }] : []), ...options]
  const known = offered.filter(o => chosen.includes(o.id))
  const names = known.map(o => o.name).join('、')
  const label = !chosen.length ? '选择…' : !known.length ? '已删除的选项' : known.length > 1 && widthOf(names) > NAMES_WIDTH ? `${known[0].name} 等 ${known.length} 项` : names
  const toggle = (id: string) => onChange(stored(offered.filter(o => (o.id === id) !== chosen.includes(o.id)).map(o => o.id), []))
  return (
    <div className="relative min-w-0">
      <button onClick={() => setOpen(true)} title={names || undefined} aria-expanded={open} className={cx(sel, 'max-w-full inline-flex items-center gap-1', !known.length && 'text-muted')}>
        <span className="truncate">{label}</span><ChevronDown size={12} className="shrink-0 text-muted" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="p-1.5">
        <div className="px-2 pb-1 text-xs text-muted">{op === 'is_not' ? '可以选多个，选中的都排除' : '可以选多个，符合其中一个就算'}</div>
        <div className="max-h-64 overflow-y-auto scroll-thin">
          {offered.map((o, i) => (
            <label key={o.id} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-sunken text-sm cursor-pointer">
              {/* Focus inside this layer, so that Escape closes it alone and not the panel under it. */}
              <input type="checkbox" autoFocus={i === 0} checked={chosen.includes(o.id)} disabled={!chosen.includes(o.id) && known.length >= MAX_FILTER_VALUES}
                className="accent-[var(--myo-accent)]" onChange={() => toggle(o.id)} />
              <OptionChip name={o.name} color={o.color} />
            </label>
          ))}
          {!offered.length && <div className="px-2 py-1 text-sm text-muted">还没有选项</div>}
        </div>
      </Popover>
    </div>
  )
}

function InputValues({ number, op, value, onChange }: { number: boolean, op: FilterOp, value: unknown, onChange: (v: unknown) => void }) {
  const parse = (texts: string[]) => texts.filter(x => x !== '').map(x => number ? Number(x) : x).filter(x => !Number.isNaN(x))
  const saved = parse((Array.isArray(value) ? value : [value]).map(v => String(v ?? '')))
  // Boxes left empty stay out of the view: an empty string is contained in everything. They, and a number half typed,
  // live here for as long as the rest still says what the view does.
  const [draft, setDraft] = useState<string[]>([])
  const kept = JSON.stringify(parse(draft)) === JSON.stringify(saved) ? draft : saved.map(String)
  const boxes = kept.length ? kept : ['']
  const set = (next: string[]) => { setDraft(next); onChange(stored(parse(next), '')) }
  return (
    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
      {boxes.map((text, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-xs text-muted">{op === 'is_not' ? '也不是' : '或'}</span>}
          <span className="relative">
            <input className={cx(sel, 'w-32', boxes.length > 1 && 'pr-6')} value={text} onChange={e => set(boxes.map((x, j) => j === i ? e.target.value : x))} placeholder="值" />
            {boxes.length > 1 && <button title="去掉这个值" onClick={() => set(boxes.filter((_, j) => j !== i))} className="absolute right-1 inset-y-0 text-muted hover:text-danger"><X size={12} /></button>}
          </span>
        </Fragment>
      ))}
      {ANY_OF_OPS.has(op) && boxes.length < MAX_FILTER_VALUES && (
        <button title={op === 'is_not' ? '再加一个要排除的值' : '再加一个值，符合其中一个就算'} onClick={() => set([...boxes, ''])}
          className="h-7 px-1.5 inline-flex items-center gap-0.5 rounded text-[13px] text-muted hover:bg-sunken hover:text-ink"><Plus size={12} /> {op === 'is_not' ? '也不是' : '或'}</button>
      )}
    </div>
  )
}

export { OptionChip }
