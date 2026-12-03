import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Ellipsis, ExternalLink, Plus, Upload, X } from 'lucide-react'
import type { DateValue, PropertyDef, PropValue, SelectOption } from '@/shared/model'
import { OPTION_COLORS, SYS } from '@/shared/model'
import { api, newId, patchCollection, uploadFile, type ViewData } from '../../api'
import { titleOf, useNode, useNodes } from '../../store'
import { OptionChip, Popover, cx } from '../primitives'
import { OptionFields } from './PropertyMenu'

// One editor per property type. Values are the persisted shapes from shared/model.

export function PropValueView({ def, value, compact }: { def: PropertyDef, value: PropValue | undefined, compact?: boolean }) {
  const navigate = useNavigate()
  // Relation targets and text mentions: titles come by id, batched with every other cell's.
  useNodes(def.type === 'relation' && Array.isArray(value) ? value as string[] : typeof value === 'string' && value.includes(':page{#') ? [...value.matchAll(/:page\{#([^}\s]+)\}/g)].map(m => m[1]) : [])
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) {
    return <span className="text-muted/60">{compact ? '' : '空'}</span>
  }
  switch (def.type) {
    case 'checkbox': return <input type="checkbox" checked={value === true} readOnly className="accent-[var(--accent)] pointer-events-none" />
    case 'select': {
      const o = def.options?.find(o => o.id === value)
      // An option deleted from the schema leaves the value empty (see the options editor).
      return o ? <OptionChip name={o.name} color={o.color} /> : <span className="text-muted/60">{compact ? '' : '空'}</span>
    }
    case 'multi_select': return (
      // Compact (a table cell of fixed height): one line, clipped; wrapped chips would spill above and below.
      <span className={cx('inline-flex gap-1', compact ? 'flex-nowrap' : 'flex-wrap')}>
        {(value as string[]).map(id => { const o = def.options?.find(o => o.id === id); return o ? <OptionChip key={id} name={o.name} color={o.color} /> : null })}
      </span>
    )
    case 'relation': return (
      <span className={cx('inline-flex gap-x-2 gap-y-0.5', compact ? 'flex-nowrap' : 'flex-wrap')}>
        {(value as string[]).map(id => {
          const title = titleOf(id)
          return (
            <a key={id} href={`/p/${id}`} onClick={e => { e.preventDefault(); e.stopPropagation(); navigate(`/p/${id}`) }}
              className={cx('underline decoration-line-strong underline-offset-2 hover:decoration-accent', title === null && 'text-danger')}>
              {title === null ? '已删除页面' : title === undefined ? '…' : title || '未命名'}
            </a>
          )
        })}
      </span>
    )
    case 'files': return (
      <span className="inline-flex flex-wrap gap-1">
        {(value as string[]).map(id => <img key={id} src={`/files/${id}?w=320`} className={cx('rounded object-cover bg-sunken', compact ? 'size-6' : 'size-10')} alt="" />)}
      </span>
    )
    case 'date': {
      const d = value as DateValue
      return <span>{d.start}{d.end ? ` → ${d.end}` : ''}</span>
    }
    case 'url': return <a href={value as string} target="_blank" rel="noopener" className="text-accent truncate" onClick={e => e.stopPropagation()}>{value as string}</a>
    case 'number': return <span className="tabular-nums">{String(value)}</span>
    default: {
      const text = String(value)
      if (!text.includes(':page{#')) return <span className={cx(compact && 'truncate')}>{text}</span>
      // Split on mention tokens; odd indexes are page ids.
      const parts = text.split(/:page\{#([^}\s]+)\}/)
      return (
        <span className={cx(compact && 'truncate')}>
          {parts.map((part, i) => {
            if (i % 2 === 0) return part
            const title = titleOf(part)
            return (
              <a key={i} href={`/p/${part}`} onClick={e => { e.preventDefault(); e.stopPropagation(); navigate(`/p/${part}`) }}
                className={cx('text-accent hover:underline', title === null && 'text-danger')}>{title === null ? '已删除页面' : title === undefined ? '…' : title || '未命名'}</a>
            )
          })}
        </span>
      )
    }
  }
}

interface EditorProps {
  def: PropertyDef
  value: PropValue | undefined
  onChange: (v: PropValue) => void
  /** collection that owns the schema, for creating select options inline */
  collectionId: string
  onSchemaChange?: () => void
  /** Full access to the collection: options can be renamed, recoloured and deleted from the dropdown. */
  canEditSchema?: boolean
}

export function PropEditor(props: EditorProps) {
  const { def, value, onChange } = props
  switch (def.type) {
    case 'text': return <TextInput value={(value as string) ?? ''} onChange={onChange} multiline />
    case 'url': return (
      <div className="flex items-center gap-1 w-full">
        <TextInput value={(value as string) ?? ''} onChange={onChange} placeholder="https://" />
        {typeof value === 'string' && value && <a href={value} target="_blank" rel="noopener" className="text-muted hover:text-ink"><ExternalLink size={14} /></a>}
      </div>
    )
    case 'number': return <NumberInput value={value as number | null} onChange={onChange} />
    case 'checkbox': return <input type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} className="size-4 accent-[var(--accent)]" />
    case 'date': return <DateInput value={value as DateValue | null} onChange={onChange} />
    case 'select': case 'multi_select': return <SelectEditor {...props} />
    case 'relation': return <RelationEditor {...props} />
    case 'files': return <FilesEditor value={(value as string[]) ?? []} onChange={onChange} />
  }
}

const fieldCls = 'w-full bg-transparent rounded px-1.5 py-0.5 -mx-1.5 outline-none hover:bg-sunken focus:bg-sunken placeholder:text-muted/60'

function TextInput({ value, onChange, placeholder, multiline }: { value: string, onChange: (v: string) => void, placeholder?: string, multiline?: boolean }) {
  if (multiline) {
    return (
      <textarea value={value} placeholder={placeholder ?? '空'} rows={1}
        onChange={e => onChange(e.target.value)}
        ref={el => { if (el) { el.style.height = '0'; el.style.height = el.scrollHeight + 'px' } }}
        className={cx(fieldCls, 'resize-none leading-6 overflow-hidden')} />
    )
  }
  return <input value={value} placeholder={placeholder ?? '空'} onChange={e => onChange(e.target.value)} className={fieldCls} />
}

function NumberInput({ value, onChange }: { value: number | null, onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value))
  return (
    <input value={text} inputMode="decimal" placeholder="空"
      onChange={e => {
        setText(e.target.value)
        const n = e.target.value.trim() === '' ? null : Number(e.target.value)
        if (n === null || Number.isFinite(n)) onChange(n)
      }}
      className={cx(fieldCls, 'tabular-nums')} />
  )
}

function DateInput({ value, onChange }: { value: DateValue | null, onChange: (v: DateValue | null) => void }) {
  const start = value?.start?.slice(0, 10) ?? ''
  const end = value?.end?.slice(0, 10) ?? ''
  return (
    <div className="flex items-center gap-1.5 text-sm">
      <input type="date" value={start} onChange={e => onChange(e.target.value ? { start: e.target.value, ...(end ? { end } : {}) } : null)} className={cx(fieldCls, 'w-auto')} />
      {start && (end
        ? <><span className="text-muted">→</span><input type="date" value={end} onChange={e => onChange({ start, ...(e.target.value ? { end: e.target.value } : {}) })} className={cx(fieldCls, 'w-auto')} /></>
        : <button className="text-xs text-muted hover:text-ink" onClick={() => onChange({ start, end: start })}>+ 结束日期</button>)}
    </div>
  )
}

function SelectEditor({ def, value, onChange, collectionId, onSchemaChange, canEditSchema }: EditorProps) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const multi = def.type === 'multi_select'
  const selected: string[] = multi ? ((value as string[]) ?? []) : (value ? [value as string] : [])
  const options = def.options ?? []
  const filtered = options.filter(o => o.name.toLowerCase().includes(q.trim().toLowerCase()))
  const exact = options.some(o => o.name === q.trim())

  const toggle = (id: string) => {
    if (multi) onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id])
    else { onChange(selected[0] === id ? null : id); setOpen(false) }
  }

  const createOption = async () => {
    const name = q.trim()
    if (!name) return
    const opt: SelectOption = { id: newId('o_'), name, color: OPTION_COLORS[options.length % OPTION_COLORS.length] }
    await patchCollection(collectionId, ({ schema }) => ({
      schema: { properties: schema.properties.map(p => p.id === def.id ? { ...p, options: [...(p.options ?? []), opt] } : p) },
    }))
    def.options = [...options, opt]
    onSchemaChange?.()
    setQ('')
    toggle(opt.id)
  }

  // Edits the option in the collection's schema; a deleted one also leaves this value.
  const saveOptions = async (next: SelectOption[]) => {
    def.options = next
    onSchemaChange?.()
    await patchCollection(collectionId, ({ schema }) => ({
      schema: { properties: schema.properties.map(p => p.id === def.id ? { ...p, options: next } : p) },
    }))
  }
  const removeOption = (id: string) => {
    setEditing(null)
    if (selected.includes(id)) onChange(multi ? selected.filter(s => s !== id) : null)
    void saveOptions(options.filter(o => o.id !== id))
  }

  return (
    <div className="relative w-full">
      <button onClick={() => setOpen(true)} className={cx(fieldCls, 'text-left min-h-7 flex flex-wrap gap-1 items-center')}>
        {selected.length ? selected.map(id => {
          const o = options.find(o => o.id === id)
          return o ? <OptionChip key={id} name={o.name} color={o.color} /> : null
        }) : <span className="text-muted/60">空</span>}
      </button>
      <Popover open={open} portal onClose={() => { setOpen(false); setQ(''); setEditing(null) }}>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="搜索或新建选项"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (filtered[0] && !q.trim()) toggle(filtered[0].id); else if (exact) toggle(options.find(o => o.name === q.trim())!.id); else void createOption() } }}
          className="w-full h-8 px-2 mb-1 rounded bg-sunken text-sm outline-none" />
        <div className="max-h-64 overflow-y-auto scroll-thin">
          {filtered.map(o => editing === o.id
            ? (
              <div key={o.id} className="px-1 py-1 rounded bg-sunken/60">
                <OptionFields option={o} onChange={next => void saveOptions(options.map(x => x.id === o.id ? next : x))} onRemove={() => removeOption(o.id)} />
              </div>
            )
            : (
              <div key={o.id} className="group/opt flex items-center rounded hover:bg-sunken">
                <button onClick={() => toggle(o.id)} className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1 text-left">
                  <OptionChip name={o.name} color={o.color} />
                  {selected.includes(o.id) && <span className="ml-auto text-accent text-xs">✓</span>}
                </button>
                {canEditSchema && (
                  <button title="编辑选项" onClick={() => setEditing(o.id)} className="p-1 mr-1 rounded text-muted hover:text-ink opacity-0 group-hover/opt:opacity-100 pointer-coarse:opacity-100"><Ellipsis size={14} /></button>
                )}
              </div>
            ))}
          {q.trim() && !exact && (
            <button onClick={() => void createOption()} className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-sunken text-left text-sm text-ink-soft">
              <Plus size={13} /> 新建「{q.trim()}」
            </button>
          )}
        </div>
      </Popover>
    </div>
  )
}

function RelationEditor({ def, value, onChange }: EditorProps) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const selected = (value as string[]) ?? []
  const target = useNode(def.target)
  // Members of the target collection matching the typed title, from the server (a collection may be large).
  const [candidates, setCandidates] = useState<{ id: string, title: string }[]>([])
  useEffect(() => {
    if (!open || !def.target) return
    let stale = false
    const needle = q.trim()
    const timer = setTimeout(() => {
      api<ViewData>(`/api/collections/${def.target}/query`, { body: { filters: needle ? [{ property: SYS.title, op: 'contains', value: needle }] : [], sorts: [], limit: 60 } })
        .then(d => { if (!stale) setCandidates(d.rows) }).catch(() => {})
    }, needle ? 150 : 0)
    return () => { stale = true; clearTimeout(timer) }
  }, [open, def.target, q])

  const toggle = (id: string) => {
    if (def.multiple) onChange(selected.includes(id) ? selected.filter(s => s !== id) : [...selected, id])
    else { onChange(selected[0] === id ? [] : [id]); setOpen(false) }
  }

  return (
    <div className="relative w-full">
      <div onClick={() => setOpen(true)} className={cx(fieldCls, 'cursor-pointer min-h-7 flex items-center')}>
        <PropValueView def={def} value={selected} />
      </div>
      <Popover open={open} portal onClose={() => { setOpen(false); setQ('') }} className="w-72">
        {!def.target && <div className="px-2 py-1.5 text-sm text-muted">这个关联属性还没有选择目标集合</div>}
        {def.target && <>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={`在「${target?.title ?? ''}」中搜索`}
            className="w-full h-8 px-2 mb-1 rounded bg-sunken text-sm outline-none" />
          <div className="max-h-72 overflow-y-auto scroll-thin">
            {candidates.map(n => (
              <button key={n.id} onClick={() => toggle(n.id)} className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-sunken text-left text-sm">
                <span className="truncate">{n.title || '未命名'}</span>
                {selected.includes(n.id) && <span className="ml-auto text-accent text-xs">✓</span>}
              </button>
            ))}
            {!candidates.length && <div className="px-2 py-1.5 text-sm text-muted">没有匹配的页面</div>}
          </div>
        </>}
      </Popover>
    </div>
  )
}

function FilesEditor({ value, onChange }: { value: string[], onChange: (v: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      const rows = []
      for (const f of files) rows.push(await uploadFile(f))
      onChange([...value, ...rows.map(r => r.id).filter(id => !value.includes(id))])
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map(id => (
        <span key={id} className="relative group">
          <a href={`/files/${id}`} target="_blank" rel="noopener"><img src={`/files/${id}?w=320`} className="size-16 rounded-md object-cover bg-sunken border border-line" alt="" /></a>
          <button onClick={() => onChange(value.filter(v => v !== id))}
            className="absolute -top-1.5 -right-1.5 size-5 rounded-full bg-surface border border-line text-muted hover:text-danger hidden group-hover:inline-flex pointer-coarse:inline-flex items-center justify-center"><X size={11} /></button>
        </span>
      ))}
      <button onClick={() => input.current?.click()} disabled={busy}
        className="size-16 rounded-md border border-dashed border-line-strong text-muted hover:text-ink hover:border-accent inline-flex items-center justify-center">
        {busy ? '…' : <Upload size={16} />}
      </button>
      <input ref={input} type="file" multiple hidden onChange={e => { void upload(e.target.files); e.target.value = '' }} />
    </div>
  )
}
