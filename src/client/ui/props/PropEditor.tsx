import { useEffect, useRef, useState } from 'react'
import { AtSign, Ellipsis, ExternalLink, FileText, Plus, Upload, X } from 'lucide-react'
import { fileUrl, listOf, type DateValue, type PropertyDef, type PropValue, type SelectOption } from '@/shared/model'
import { OPTION_COLORS, SYS } from '@/shared/model'
import { api, newId, failedText, patchCollection, uploadFiles, type UploadProgress, type ViewData } from '../../api'
import { titleOf, useNode, useNodes } from '../../store'
import { OptionChip, Popover, cx } from '../primitives'
import { OptionFields } from './PropertyMenu'
import { PagePicker } from '../PagePicker'
import { usePageLink } from '../peek'
import { UNKNOWN_PAGE, mentionedIds, splitMentions } from '@/shared/mentions'

// One editor per property type. Values are the persisted shapes from shared/model.

/** A url property's value as a link target, or null: imported data holds plain words in url fields, and
 *  using those as href turns them into relative links into this app. */
const linkable = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:' ? v : null } catch { return null }
}

/**
 * A property on a card, where no header names it: checkboxes, numbers and dates come with their name, which the value
 * alone does not tell. The value goes to a second line where both do not fit in one.
 */
export function CardProp({ def, value }: { def: PropertyDef, value: PropValue | undefined }) {
  if (def.type === 'checkbox') {
    return (
      <span className={cx('inline-flex items-center gap-1.5 min-w-0', value !== true && 'text-muted')}>
        <PropValueView def={def} value={value === true} compact /><span className="truncate">{def.name}</span>
      </span>
    )
  }
  if ((def.type !== 'number' && def.type !== 'date') || value === undefined || value === null) return <PropValueView def={def} value={value} compact />
  return (
    <span className="flex flex-wrap gap-x-1.5 min-w-0">
      <span className="min-w-0 truncate text-muted">{def.name}</span><PropValueView def={def} value={value} compact />
    </span>
  )
}

/** A file of a files property: its picture, or a sign for one that has none (a video without a cover, a document). */
function FileThumb({ id, className }: { id: string, className: string }) {
  const [none, setNone] = useState(false)
  return none
    ? <span className={cx('inline-flex items-center justify-center bg-sunken text-muted', className)}><FileText className="size-1/2" /></span>
    : <img src={fileUrl(id, 320)} onError={() => setNone(true)} className={cx('object-cover bg-sunken', className)} alt="" />
}

export function PropValueView({ def, value, compact }: { def: PropertyDef, value: PropValue | undefined, compact?: boolean }) {
  const pageLink = usePageLink()
  // Relation targets and text mentions: titles come by id, batched with every other cell's.
  useNodes(def.type === 'relation' && Array.isArray(value) ? value as string[] : def.type === 'text' && typeof value === 'string' ? mentionedIds(value) : [])
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) {
    return <span className="text-muted/60">{compact ? '' : '空'}</span>
  }
  switch (def.type) {
    case 'checkbox': return <input type="checkbox" checked={value === true} readOnly className="accent-[var(--myo-accent)] pointer-events-none" />
    case 'select': {
      const o = def.options?.find(o => o.id === value)
      // An option deleted from the schema leaves the value empty (see the options editor).
      return o ? <OptionChip name={o.name} color={o.color} /> : <span className="text-muted/60">{compact ? '' : '空'}</span>
    }
    case 'multi_select': return (
      // Compact (a table cell of fixed height): one line, clipped; wrapped chips would spill above and below.
      <span className={cx('inline-flex gap-1', compact ? 'flex-nowrap' : 'flex-wrap')}>
        {listOf(value).map(id => { const o = def.options?.find(o => o.id === id); return o ? <OptionChip key={id} name={o.name} color={o.color} /> : null })}
      </span>
    )
    case 'relation': return (
      <span className={cx('inline-flex gap-x-2 gap-y-0.5', compact ? 'flex-nowrap' : 'flex-wrap')}>
        {listOf(value).map(id => {
          const title = titleOf(id)
          return (
            <a key={id} href={`/p/${id}`} onClick={e => { e.stopPropagation(); pageLink(id).onClick(e) }}
              className={cx('underline decoration-line-strong underline-offset-2 hover:decoration-accent', title === null && 'text-danger')}>
              {title === null ? UNKNOWN_PAGE : title === undefined ? '…' : title || '未命名'}
            </a>
          )
        })}
      </span>
    )
    case 'files': return (
      <span className="inline-flex flex-wrap gap-1">
        {listOf(value).map(id => <FileThumb key={id} id={id} className={cx('rounded', compact ? 'size-6' : 'size-10')} />)}
      </span>
    )
    case 'date': {
      const d = value as DateValue
      return <span>{d.start}{d.end ? ` → ${d.end}` : ''}</span>
    }
    case 'url': {
      const href = linkable(value)
      return href
        ? <a href={href} target="_blank" rel="noopener" className="text-accent truncate" onClick={e => e.stopPropagation()}>{href}</a>
        : <span className={cx(compact && 'truncate')}>{String(value)}</span>
    }
    case 'number': return <span className="tabular-nums">{String(value)}</span>
    default: {
      const text = String(value)
      return (
        <span className={cx(compact ? 'truncate' : 'whitespace-pre-wrap break-words')}>
          {splitMentions(text).map((s, i) => {
            if ('text' in s) return s.text
            const title = titleOf(s.id)
            return (
              <a key={i} href={`/p/${s.id}`} data-page-id={s.id} onClick={e => { e.stopPropagation(); pageLink(s.id).onClick(e) }}
                title={title === null ? `页面不存在或无权查看（${s.id}）` : undefined}
                className={cx('text-accent hover:underline', title === null && 'text-danger')}>{s.label || (title === null ? UNKNOWN_PAGE : title === undefined ? '…' : title || '未命名')}</a>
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
  /** Text with page mentions shows rendered until clicked (the page's property panel; a table cell already does). */
  preview?: boolean
}

export function PropEditor(props: EditorProps) {
  const { def, value, onChange } = props
  switch (def.type) {
    case 'text': return <TextField def={def} value={typeof value === 'string' ? value : ''} onChange={onChange} preview={props.preview} />
    case 'url': return (
      <div className="flex items-center gap-1 w-full">
        <TextInput value={(value as string) ?? ''} onChange={onChange} placeholder="https://" />
        {linkable(value) && <a href={linkable(value)!} target="_blank" rel="noopener" className="text-muted hover:text-ink"><ExternalLink size={14} /></a>}
      </div>
    )
    case 'number': return <NumberInput value={value as number | null} onChange={onChange} />
    case 'checkbox': return <input type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} className="size-4 accent-[var(--myo-accent)]" />
    case 'date': return <DateInput value={value as DateValue | null} onChange={onChange} />
    case 'select': case 'multi_select': return <SelectEditor {...props} />
    case 'relation': return <RelationEditor {...props} />
    case 'files': return <FilesEditor value={listOf(value)} onChange={onChange} />
  }
}

const fieldCls = 'w-full bg-transparent rounded px-1.5 py-0.5 -mx-1.5 outline-none hover:bg-sunken focus:bg-sunken placeholder:text-muted/60'

function TextInput({ value, onChange, placeholder }: { value: string, onChange: (v: string) => void, placeholder?: string }) {
  return <input value={value} placeholder={placeholder ?? '空'} onChange={e => onChange(e.target.value)} className={fieldCls} />
}

/**
 * A text property. Typing `[[` or pressing「@」searches pages and puts `:page{#id}` at the caret (in place of the
 * `[[`). With `preview`, text holding mentions shows them as links until clicked, then edits the source; plain
 * text stays an input.
 */
function TextField({ def, value, onChange, preview }: { def: PropertyDef, value: string, onChange: (v: string) => void, preview?: boolean }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [focused, setFocused] = useState(false)
  // Range the picked mention replaces; set while the page search is open.
  const [picking, setPicking] = useState<{ start: number, end: number } | null>(null)
  const caret = useRef<number | null>(null)
  const rendered = preview && !focused && !picking && splitMentions(value).some(s => 'id' in s)

  // Focus and caret after switching from the rendered view, or after the page search closes (both set `focused`
  // first, so the field is mounted).
  useEffect(() => {
    const el = input.current
    if (caret.current === null || !el || picking) return
    const at = caret.current
    caret.current = null
    el.focus()
    el.setSelectionRange(at, at)
  })

  const pick = (id: string) => {
    if (!picking) return
    const token = `:page{#${id}}`
    onChange(value.slice(0, picking.start) + token + value.slice(picking.end))
    caret.current = picking.start + token.length
    setPicking(null)
    setFocused(true)
  }
  const openPicker = () => {
    const el = input.current
    // Unfocused, the field's selection is stale: add at the end.
    const live = el && document.activeElement === el
    setPicking(live ? { start: el.selectionStart, end: el.selectionEnd } : { start: value.length, end: value.length })
  }

  if (rendered) {
    return (
      <div onClick={() => { caret.current = value.length; setFocused(true) }} className={cx(fieldCls, 'cursor-text leading-6 min-h-6')}>
        <PropValueView def={def} value={value} />
      </div>
    )
  }
  return (
    <div className="group/text flex items-start gap-1 w-full">
      <textarea ref={el => { input.current = el; if (el) { el.style.height = '0'; el.style.height = el.scrollHeight + 'px' } }}
        value={value} placeholder="空" rows={1}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={e => {
          const next = e.target.value, at = e.target.selectionStart
          onChange(next)
          if (next.length > value.length && at >= 2 && next.slice(at - 2, at) === '[[') setPicking({ start: at - 2, end: at })
        }}
        className={cx(fieldCls, 'resize-none leading-6 overflow-hidden')} />
      {/* mousedown keeps the field focused, so its caret is where the mention goes. */}
      <button type="button" title="提及页面（或输入 [[）" onMouseDown={e => e.preventDefault()} onClick={openPicker}
        className="shrink-0 mt-0.5 size-6 inline-flex items-center justify-center rounded text-muted hover:text-ink hover:bg-sunken invisible group-hover/text:visible group-focus-within/text:visible">
        <AtSign size={13} />
      </button>
      <PagePicker open={!!picking} title="提及页面" placeholder="搜索要提及的页面…" onPick={pick}
        onClose={() => { caret.current = picking?.end ?? null; setPicking(null); setFocused(true) }} />
    </div>
  )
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
  const selected: string[] = multi ? listOf(value) : (typeof value === 'string' && value ? [value] : [])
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
      <Popover open={open} onClose={() => { setOpen(false); setQ(''); setEditing(null) }}>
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
  const selected = listOf(value)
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
      <Popover open={open} onClose={() => { setOpen(false); setQ('') }} className="w-72">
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
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [error, setError] = useState('')
  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setError('')
    const { stored, failed } = await uploadFiles([...files], setProgress)
    setProgress(null)
    if (stored.length) onChange([...value, ...stored.map(r => r.id).filter(id => !value.includes(id))])
    if (failed.length) setError(`没有传上去：${failedText(failed)}`)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map(id => (
        <span key={id} className="relative group">
          <a href={fileUrl(id)} target="_blank" rel="noopener"><FileThumb id={id} className="size-16 rounded-md border border-line" /></a>
          <button onClick={() => onChange(value.filter(v => v !== id))}
            className="absolute -top-1.5 -right-1.5 size-5 rounded-full bg-surface border border-line text-muted hover:text-danger hidden group-hover:inline-flex pointer-coarse:inline-flex items-center justify-center"><X size={11} /></button>
        </span>
      ))}
      <button onClick={() => input.current?.click()} disabled={!!progress}
        className="size-16 rounded-md border border-dashed border-line-strong text-muted hover:text-ink hover:border-accent inline-flex items-center justify-center">
        {progress ? <span className="text-xs tabular-nums">{progress.of > 1 ? `${progress.at} / ${progress.of}` : `${Math.round(progress.part * 100)}%`}</span> : <Upload size={16} />}
      </button>
      <input ref={input} type="file" multiple hidden onChange={e => { void upload(e.target.files); e.target.value = '' }} />
      {error && <p role="alert" className="w-full text-xs text-danger">{error}</p>}
    </div>
  )
}
