import { useState } from 'react'
import { ChevronDown, EyeOff, Eye, Plus, Trash2 } from 'lucide-react'
import { newId } from '../../api'
import { useTree } from '../../store'
import { OPTION_COLORS, PROP_TYPE_LABEL, type CollectionSchema, type PropertyDef, type PropType } from '@/shared/model'
import { Button, Modal, OptionChip, cx } from '../primitives'

const inp = 'h-7 rounded bg-sunken px-2 text-[13px] outline-none focus:ring-1 focus:ring-accent/40'

export function SchemaEditor({ open, onClose, schema, onChange, collectionId }: {
  open: boolean
  onClose: () => void
  schema: CollectionSchema
  onChange: (s: CollectionSchema) => void
  collectionId: string
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const tree = useTree()
  const collections = tree.filter(n => n.kind === 'collection')

  const set = (id: string, patch: Partial<PropertyDef>) => onChange({ properties: schema.properties.map(p => p.id === id ? { ...p, ...patch } : p) })
  const add = () => {
    const p: PropertyDef = { id: newId('p_'), name: `属性 ${schema.properties.length + 1}`, type: 'text' }
    onChange({ properties: [...schema.properties, p] })
    setExpanded(p.id)
  }
  const move = (id: string, dir: -1 | 1) => {
    const i = schema.properties.findIndex(p => p.id === id)
    const j = i + dir
    if (j < 0 || j >= schema.properties.length) return
    const next = [...schema.properties]
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange({ properties: next })
  }

  return (
    <Modal open={open} onClose={onClose} title="属性" wide>
      <div className="px-5 pb-5 max-h-[65vh] overflow-y-auto scroll-thin">
        <p className="text-[12.5px] text-muted mb-3">改名不影响已有的值和历史；删除属性后，旧版本里仍保留原值。内部属性只在后台可见，不会通过 CMS API 输出。</p>
        <ul className="space-y-1">
          {schema.properties.map((p, i) => (
            <li key={p.id} className="rounded-lg border border-line">
              <div className="flex items-center gap-2 px-2 py-1.5">
                <div className="flex flex-col -my-1">
                  <button disabled={i === 0} onClick={() => move(p.id, -1)} className="text-muted hover:text-ink disabled:opacity-20 text-[10px] leading-3">▲</button>
                  <button disabled={i === schema.properties.length - 1} onClick={() => move(p.id, 1)} className="text-muted hover:text-ink disabled:opacity-20 text-[10px] leading-3">▼</button>
                </div>
                <input value={p.name} onChange={e => set(p.id, { name: e.target.value })} className={cx(inp, 'flex-1')} />
                <select value={p.type} onChange={e => set(p.id, { type: e.target.value as PropType, ...(['select', 'multi_select'].includes(e.target.value) && !p.options ? { options: [] } : {}) })} className={inp}>
                  {(Object.keys(PROP_TYPE_LABEL) as PropType[]).map(t => <option key={t} value={t}>{PROP_TYPE_LABEL[t]}</option>)}
                </select>
                <button title={p.internal ? '内部属性（不对外输出）' : '公开属性'} onClick={() => set(p.id, { internal: !p.internal })}
                  className={cx('size-7 inline-flex items-center justify-center rounded hover:bg-sunken', p.internal ? 'text-[#c58a3a]' : 'text-muted')}>
                  {p.internal ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="size-7 inline-flex items-center justify-center rounded hover:bg-sunken text-muted">
                  <ChevronDown size={14} className={cx('transition-transform', expanded === p.id && 'rotate-180')} />
                </button>
              </div>
              {expanded === p.id && (
                <div className="border-t border-line px-3 py-3 space-y-3 text-[13px]">
                  {p.type === 'relation' && (
                    <div className="flex items-center gap-3">
                      <span className="text-muted w-16">目标集合</span>
                      <select value={p.target ?? ''} onChange={e => set(p.id, { target: e.target.value || undefined })} className={inp}>
                        <option value="">选择…</option>
                        {collections.map(c => <option key={c.id} value={c.id}>{c.title || '未命名'}{c.id === collectionId ? '（本集合）' : ''}</option>)}
                      </select>
                      <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!!p.multiple} onChange={e => set(p.id, { multiple: e.target.checked })} className="accent-[var(--accent)]" /> 允许多个</label>
                    </div>
                  )}
                  {(p.type === 'select' || p.type === 'multi_select') && (
                    <div>
                      <div className="text-muted mb-1.5">选项</div>
                      <ul className="space-y-1">
                        {(p.options ?? []).map(o => (
                          <li key={o.id} className="flex items-center gap-2">
                            <select value={o.color} onChange={e => set(p.id, { options: p.options!.map(x => x.id === o.id ? { ...x, color: e.target.value } : x) })} className={cx(inp, 'w-20')}>
                              {OPTION_COLORS.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                            <input value={o.name} onChange={e => set(p.id, { options: p.options!.map(x => x.id === o.id ? { ...x, name: e.target.value } : x) })} className={cx(inp, 'flex-1')} />
                            <OptionChip name={o.name || ' '} color={o.color} />
                            <button onClick={() => set(p.id, { options: p.options!.filter(x => x.id !== o.id) })} className="text-muted hover:text-danger"><Trash2 size={13} /></button>
                          </li>
                        ))}
                      </ul>
                      <Button size="sm" className="mt-1.5" onClick={() => set(p.id, { options: [...(p.options ?? []), { id: newId('o_'), name: '新选项', color: OPTION_COLORS[(p.options?.length ?? 0) % OPTION_COLORS.length] }] })}><Plus size={13} /> 添加选项</Button>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-muted font-mono text-[11px]">{p.id}</span>
                    <Button size="sm" variant="danger" onClick={() => { onChange({ properties: schema.properties.filter(x => x.id !== p.id) }); setExpanded(null) }}><Trash2 size={13} /> 删除属性</Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        <Button size="sm" className="mt-3" onClick={add}><Plus size={14} /> 添加属性</Button>
      </div>
    </Modal>
  )
}
