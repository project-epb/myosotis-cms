import { useState } from 'react'
import { ArrowUpDown, Columns3, Filter, Plus, X, Image, SquareKanban } from 'lucide-react'
import { boardGroup } from '@/shared/board'
import { COVER_FROM_BODY, COVER_FROM_PAGE, SYS, type CollectionSchema, type FilterOp, type PropertyDef, type ViewDef, type ViewFilter } from '@/shared/model'
import { Button, OptionChip, Popover, cx } from '../primitives'

const OPS: Record<FilterOp, string> = { is: '是', is_not: '不是', contains: '包含', empty: '为空', not_empty: '不为空', gt: '大于', lt: '小于' }

function opsFor(def: PropertyDef | undefined): FilterOp[] {
  if (!def) return ['contains', 'is', 'empty', 'not_empty']
  switch (def.type) {
    case 'number': return ['is', 'gt', 'lt', 'empty', 'not_empty']
    case 'checkbox': return ['is']
    case 'select': case 'multi_select': case 'relation': return ['is', 'is_not', 'empty', 'not_empty']
    case 'files': return ['empty', 'not_empty']
    default: return ['contains', 'is', 'empty', 'not_empty']
  }
}

const sel = 'h-7 rounded bg-sunken px-1.5 text-[13px] outline-none'

export type ToolbarPanel = null | 'filter' | 'sort' | 'cols'

/** `panel`/`onPanel` let the page open a panel (a header menu's 筛选 opens the filters it just added to). */
export function ViewToolbar({ view, schema, onChange, panel, onPanel }: { view: ViewDef, schema: CollectionSchema, onChange: (v: ViewDef) => void, panel?: ToolbarPanel, onPanel?: (p: ToolbarPanel) => void }) {
  const [ownOpen, setOwnOpen] = useState<ToolbarPanel>(null)
  const open = onPanel ? panel ?? null : ownOpen
  const setOpen = onPanel ?? setOwnOpen
  const allProps = [{ id: SYS.title, name: '标题', type: 'text' } as PropertyDef, ...schema.properties]
  const defOf = (id: string) => allProps.find(p => p.id === id)

  const setFilter = (i: number, f: ViewFilter) => onChange({ ...view, filters: view.filters.map((x, j) => j === i ? f : x) })

  return (
    <>
      <div className="relative">
        <Button size="sm" onClick={() => setOpen('filter')} className={cx(view.filters.length > 0 && 'text-accent')}><Filter size={14} /> 筛选{view.filters.length ? ` ${view.filters.length}` : ''}</Button>
        <Popover open={open === 'filter'} onClose={() => setOpen(null)} align="right" className="w-[30rem] p-2">
          {view.filters.map((f, i) => {
            const def = defOf(f.property)
            const ops = opsFor(def)
            return (
              <div key={i} className="flex items-center gap-1.5 mb-1.5">
                <select className={sel} value={f.property} onChange={e => setFilter(i, { property: e.target.value, op: opsFor(defOf(e.target.value))[0] })}>
                  {allProps.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <select className={sel} value={f.op} onChange={e => setFilter(i, { ...f, op: e.target.value as FilterOp })}>
                  {ops.map(o => <option key={o} value={o}>{OPS[o]}</option>)}
                </select>
                {f.op !== 'empty' && f.op !== 'not_empty' && <FilterValue def={def} value={f.value} onChange={v => setFilter(i, { ...f, value: v })} />}
                <button className="ml-auto text-muted hover:text-danger" onClick={() => onChange({ ...view, filters: view.filters.filter((_, j) => j !== i) })}><X size={14} /></button>
              </div>
            )
          })}
          <Button size="sm" onClick={() => onChange({ ...view, filters: [...view.filters, { property: SYS.title, op: 'contains', value: '' }] })}><Plus size={13} /> 添加筛选</Button>
        </Popover>
      </div>

      <div className="relative">
        <Button size="sm" onClick={() => setOpen('sort')} className={cx(view.sorts.length > 0 && 'text-accent')}><ArrowUpDown size={14} /> 排序</Button>
        <Popover open={open === 'sort'} onClose={() => setOpen(null)} align="right" className="w-80 p-2">
          {view.sorts.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5 mb-1.5">
              <select className={sel} value={s.property} onChange={e => onChange({ ...view, sorts: view.sorts.map((x, j) => j === i ? { ...x, property: e.target.value } : x) })}>
                {[...allProps, { id: 'sys.created', name: '创建时间' }, { id: 'sys.updated', name: '编辑时间' }].map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select className={sel} value={s.direction} onChange={e => onChange({ ...view, sorts: view.sorts.map((x, j) => j === i ? { ...x, direction: e.target.value as 'asc' | 'desc' } : x) })}>
                <option value="asc">升序</option><option value="desc">降序</option>
              </select>
              <button className="ml-auto text-muted hover:text-danger" onClick={() => onChange({ ...view, sorts: view.sorts.filter((_, j) => j !== i) })}><X size={14} /></button>
            </div>
          ))}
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
          {schema.properties.map(p => {
            const on = view.columns.includes(p.id)
            return (
              <label key={p.id} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-sunken text-sm cursor-pointer">
                <input type="checkbox" checked={on} className="accent-[var(--myo-accent)]"
                  onChange={() => onChange({ ...view, columns: on ? view.columns.filter(c => c !== p.id) : [...view.columns, p.id] })} />
                <span className="truncate">{p.name}</span>
              </label>
            )
          })}
          {!schema.properties.length && <div className="px-2 py-1.5 text-sm text-muted">还没有属性</div>}
        </Popover>
      </div>
    </>
  )
}

function FilterValue({ def, value, onChange }: { def: PropertyDef | undefined, value: unknown, onChange: (v: unknown) => void }) {
  if (def?.type === 'checkbox') {
    return <select className={sel} value={value === true ? '1' : '0'} onChange={e => onChange(e.target.value === '1')}><option value="1">已勾选</option><option value="0">未勾选</option></select>
  }
  if (def?.type === 'select' || def?.type === 'multi_select') {
    return (
      <select className={cx(sel, 'max-w-40')} value={String(value ?? '')} onChange={e => onChange(e.target.value)}>
        <option value="">选择…</option>
        {def.options?.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    )
  }
  return <input className={cx(sel, 'w-36')} value={String(value ?? '')} onChange={e => onChange(def?.type === 'number' ? Number(e.target.value) : e.target.value)} placeholder="值" />
}

export { OptionChip }
