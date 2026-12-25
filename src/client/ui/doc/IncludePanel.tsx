import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Replace, Trash2 } from 'lucide-react'
import { fitsInline, type IncludeParts, type IncludeTarget } from '@/shared/include'
import type { IncludeForm } from '@/shared/include-form'
import { markdownParams, tsxParams, type Param, type Params } from '@/shared/params'
import { adminIncludeLoader } from '../../compose'
import { nodeOf, useTreeVersion } from '../../store'
import { Button, cx } from '../primitives'
import { NodeIcon, ModelSuffix } from './PageMedia'
import type { IncludeClick } from './MarkdownEditor'

const area = 'w-full rounded-md border border-line bg-surface px-2.5 text-sm outline-none focus:border-accent'
const field = `${area} h-8`

/** The parameters an included page declares; null when it cannot be read. */
export function paramsOf(t: IncludeTarget): Params | null {
  if ('error' in t) return null
  if (t.model === 'css') return { params: [], children: false }
  return t.model === 'tsx' ? tsxParams(t.body) ?? { params: [], children: false } : markdownParams(t.body)
}

const FORMS: { form: IncludeForm, name: string }[] = [{ form: 'inline', name: '行内' }, { form: 'block', name: '独占' }, { form: 'container', name: '含内容' }]

/** Why an include cannot be written in a form; null when it can. The one it has is never refused. */
function refusal(form: IncludeForm, { place }: IncludeClick, target: IncludeTarget | null): string | null {
  if (form === place.form) return null
  const page = target && !('error' in target) ? target : null
  if (form !== 'container' && place.content.trim()) return '它含有内容，要先删掉内容才能改成别的写法'
  if (form === 'container' && page) {
    // A component that declares no Props may still take children.
    const takes = page.model === 'tsx' ? tsxParams(page.body)?.children ?? true : paramsOf(page)?.children
    if (!takes) return '这个页面不接收内容'
  }
  if (form === 'inline' && page?.model === 'markdown' && !fitsInline(page.body)) return '这个页面不止一段文字，不能行内嵌入'
  if (place.forms.includes(form)) return null
  return form === 'inline' ? '这个位置不能改成行内' : '标题、表格、加粗和链接里只能行内嵌入'
}

/**
 * The panel of a clicked include chip: the page it embeds, the form it is written in and its parameters, read from that page
 * (shared/params.ts). Placed like the mention menu, under the chip and following it; a tap outside saves and closes it.
 * Saving writes the include back (shared/include-form.ts).
 */
export function IncludePanel({ include, canWrite, onClose, onOpen, onRepoint, onSave, onDelete }: {
  include: IncludeClick | null
  canWrite: boolean
  onClose: () => void
  onOpen: (id: string) => void
  /** Picks another page for it; `next` and `form` are what the panel holds, to be written with it. */
  onRepoint: (m: IncludeClick, next: IncludeParts, form: IncludeForm) => void
  onSave: (m: IncludeClick, next: IncludeParts, form: IncludeForm) => void
  onDelete: (m: IncludeClick) => void
}) {
  useTreeVersion()
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number, top: number } | null>(null)
  const [target, setTarget] = useState<IncludeTarget | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [form, setForm] = useState<IncludeForm>('block')

  useEffect(() => {
    setTarget(null)
    setValues(include?.parts.props ?? {})
    if (include) setForm(include.place.form)
    if (!include) return
    let live = true
    void adminIncludeLoader(include.parts.ref).then(t => { if (live) setTarget(t) }, () => { if (live) setTarget({ error: '页面加载失败' }) })
    return () => { live = false }
  }, [include])

  useLayoutEffect(() => {
    if (!include) return
    const place = () => {
      const r = include.rect(), el = box.current
      if (!r || !el) return
      const m = 8, gap = 4, w = el.offsetWidth, h = el.offsetHeight
      const left = Math.min(Math.max(r.left, m), innerWidth - w - m)
      const top = r.bottom + gap + h <= innerHeight - m || r.top - gap - h < m ? r.bottom + gap : Math.max(m, r.top - gap - h)
      setPos({ left, top })
    }
    place()
    addEventListener('scroll', place, true)
    addEventListener('resize', place)
    return () => { removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [include, target])

  const leave = useRef(onClose)
  // Selecting text in a field may end outside the panel; the browser reports that as a click out there.
  const pressedOutside = useRef(false)
  useEffect(() => {
    if (!include) return
    // Not while an input method is composing: there Escape drops what is being composed.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) { e.stopPropagation(); leave.current() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [include])

  if (!include) return null
  const { parts } = include
  const id = target && !('error' in target) ? parts.ref : undefined
  const node = id ? nodeOf(id) : undefined
  const params = target ? paramsOf(target) : null
  // Declared parameters first, then any the include writes that the page does not declare.
  const declared = params?.params ?? []
  const extra: Param[] = Object.keys(values).filter(k => !declared.some(p => p.name === k)).map(name => ({ name, optional: true, description: '页面没有声明这个参数' }))
  const fields = [...declared, ...extra]
  const hint = (p: Param) => p.default !== undefined ? `默认：${p.default}` : p.optional ? '选填' : ''
  const next: IncludeParts = { ...parts, props: Object.fromEntries(fields.map(p => [p.name, values[p.name] ?? '']).filter(([, v]) => v !== '')) }
  // Compared by what they say: the order they were written in may differ, and closing must not rewrite that.
  const said = (props: Record<string, string>) => JSON.stringify(Object.entries(props).filter(([, v]) => v !== '').sort(([a], [b]) => a < b ? -1 : 1))
  const changed = canWrite && (form !== include.place.form || said(next.props) !== said(parts.props))
  // Every way out but 「取消」 keeps what was typed: a stray click must not cost it, and one undo takes it back.
  leave.current = () => changed ? onSave(include, next, form) : onClose()
  const refusals = FORMS.map(f => ({ ...f, no: refusal(f.form, include, target) }))
  const notes = [...new Set(refusals.flatMap(f => f.no ?? []))]

  return createPortal(
    <div data-layer className="fixed inset-0 z-[60]" onMouseDown={e => { pressedOutside.current = e.target === e.currentTarget }}
      onClick={e => { if (e.target === e.currentTarget && pressedOutside.current) leave.current() }}>
      <div ref={box} role="dialog" aria-label="嵌入的参数" className="fixed w-80 max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-auto rounded-lg border border-line bg-surface shadow-xl shadow-black/10 motion-safe:animate-drop-in"
        style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
        <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 border-b border-line">
          {node ? <NodeIcon node={node} /> : null}
          <span className={cx('flex-1 min-w-0 truncate text-sm font-medium', target && 'error' in target && 'text-danger')}>
            {!target ? '…' : 'error' in target ? target.error : node?.title || '未命名'}{node && <ModelSuffix node={node} />}
          </span>
          {id && <button type="button" title="打开页面" onClick={() => { leave.current(); onOpen(id) }} className="text-muted hover:text-ink"><ArrowUpRight size={15} /></button>}
          {canWrite && <button type="button" title="换一个页面" onClick={() => onRepoint(include, changed ? next : parts, form)} className="text-muted hover:text-ink"><Replace size={15} /></button>}
        </div>
        <form className="p-3 space-y-3" onSubmit={e => { e.preventDefault(); leave.current() }}>
          <div className="space-y-1">
            <div role="radiogroup" aria-label="写法" className="flex rounded-md border border-line p-0.5 text-xs">
              {refusals.map(f => (
                <button key={f.form} type="button" role="radio" aria-checked={form === f.form} disabled={!canWrite || !!f.no} title={f.no ?? undefined} onClick={() => setForm(f.form)}
                  className={cx('flex-1 h-6 rounded', form === f.form ? 'bg-sunken text-ink font-medium' : 'text-muted enabled:hover:text-ink disabled:opacity-40')}>{f.name}</button>
              ))}
            </div>
            {form !== include.place.form && <p className="text-xs text-muted">保存后生效，点外面也会保存。</p>}
            {canWrite && notes.map(n => <p key={n} className="text-xs text-muted">{n}。</p>)}
          </div>
          {target && !('error' in target) && !fields.length && <p className="text-xs text-muted">这个页面没有声明参数。Markdown 页面用 <code>:param[名字]</code>，React 组件用 <code>interface Props</code> 声明。</p>}
          {fields.map(p => (
            <label key={p.name} className="block space-y-1">
              <span className="flex items-baseline gap-1.5 text-xs">
                <span className="font-mono text-ink">{p.name}</span>
                {!p.optional && <span className="text-danger">必填</span>}
                {p.type && <span className="text-muted font-mono">{p.type}</span>}
              </span>
              {p.options
                ? (
                  <select autoFocus={include.fresh && p === fields[0]} disabled={!canWrite} value={values[p.name] ?? ''} onChange={e => setValues(v => ({ ...v, [p.name]: e.target.value }))} className={field}>
                    <option value="">{p.default !== undefined ? `默认：${p.default}` : '选填'}</option>
                    {[...new Set([...p.options, ...(values[p.name] && !p.options.includes(values[p.name]) ? [values[p.name]] : [])])].map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                )
                : p.role === 'textarea' || values[p.name]?.includes('\n')
                  // Also for a value that already has line breaks: a one-line input would drop them.
                  ? <textarea rows={3} autoFocus={include.fresh && p === fields[0]} disabled={!canWrite} value={values[p.name] ?? ''} placeholder={hint(p)}
                      onChange={e => setValues(v => ({ ...v, [p.name]: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
                      className={`${area} py-1.5 block resize-y`} />
                  : <input autoFocus={include.fresh && p === fields[0]} disabled={!canWrite} type={p.type === 'number' ? 'number' : 'text'} value={values[p.name] ?? ''} placeholder={hint(p)}
                  onChange={e => setValues(v => ({ ...v, [p.name]: e.target.value }))} className={field} />}
              {p.description && <span className="block text-xs text-muted">{p.description}</span>}
            </label>
          ))}
          {canWrite && (
            <div className="flex items-center gap-1.5 pt-1">
              <Button size="sm" type="button" title={include.place.form === 'container' ? '只删除嵌入，包着的正文留下' : undefined} onClick={() => onDelete(include)} className="text-danger"><Trash2 size={14} /> 删除</Button>
              <span className="flex-1" />
              <Button size="sm" type="button" onClick={onClose}>取消</Button>
              <Button size="sm" variant="solid" type="submit">保存</Button>
            </div>
          )}
        </form>
      </div>
    </div>,
    document.body,
  )
}
