import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Replace, Trash2 } from 'lucide-react'
import type { IncludeParts, IncludeTarget } from '@/shared/include'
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

/**
 * The panel of a clicked include chip: the page it embeds and a form for its parameters, read from that page
 * (shared/params.ts). Placed like the mention menu, under the chip and following it; a tap outside closes it.
 * Saving writes the include head back (shared/include.ts formatInclude).
 */
export function IncludePanel({ include, canWrite, onClose, onOpen, onRepoint, onSave, onDelete }: {
  include: IncludeClick | null
  canWrite: boolean
  onClose: () => void
  onOpen: (id: string) => void
  onRepoint: (m: IncludeClick) => void
  onSave: (m: IncludeClick, next: IncludeParts) => void
  onDelete: (m: IncludeClick) => void
}) {
  useTreeVersion()
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number, top: number } | null>(null)
  const [target, setTarget] = useState<IncludeTarget | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})

  useEffect(() => {
    setTarget(null)
    setValues(include?.parts.props ?? {})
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

  useEffect(() => {
    if (!include) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [include, onClose])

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
  const save = () => onSave(include, { ...parts, props: Object.fromEntries(fields.map(p => [p.name, values[p.name] ?? '']).filter(([, v]) => v !== '')) })

  return createPortal(
    <div data-layer className="fixed inset-0 z-[60]" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={box} role="dialog" aria-label="嵌入的参数" className="fixed w-80 max-w-[calc(100vw-1rem)] max-h-[70vh] overflow-auto rounded-lg border border-line bg-surface shadow-xl shadow-black/10 motion-safe:animate-drop-in"
        style={pos ?? { left: 0, top: 0, visibility: 'hidden' }}>
        <div className="flex items-center gap-2 px-3 pt-2.5 pb-2 border-b border-line">
          {node ? <NodeIcon node={node} /> : null}
          <span className={cx('flex-1 min-w-0 truncate text-sm font-medium', target && 'error' in target && 'text-danger')}>
            {!target ? '…' : 'error' in target ? target.error : node?.title || '未命名'}{node && <ModelSuffix node={node} />}
          </span>
          {id && <button type="button" title="打开页面" onClick={() => onOpen(id)} className="text-muted hover:text-ink"><ArrowUpRight size={15} /></button>}
          {canWrite && <button type="button" title="换一个页面" onClick={() => onRepoint(include)} className="text-muted hover:text-ink"><Replace size={15} /></button>}
        </div>
        <form className="p-3 space-y-3" onSubmit={e => { e.preventDefault(); if (canWrite) save() }}>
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
          {params?.children && parts.colons === '::' && <p className="text-xs text-muted">它还能接收一段正文：改写成 <code>:::include</code> 包住内容即可。</p>}
          {canWrite && (
            <div className="flex items-center gap-1.5 pt-1">
              {parts.colons !== ':::' && <Button size="sm" type="button" onClick={() => onDelete(include)} className="text-danger"><Trash2 size={14} /> 删除</Button>}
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
