import { useEffect, useRef, useState } from 'react'
import { uploadFile } from '../../api'
import { iconUrl, saveInstance, useInstance } from '../../instance'
import { Button, Spinner, cx } from '../primitives'
import { FONT_LABEL, PEEK_MODE_LABEL, savePrefs, usePrefs, type Prefs } from '../../prefs'

/** Name and icon shown in the sidebar, the login page and the browser tab. */
export function Instance() {
  const instance = useInstance()
  const [name, setName] = useState(instance.name)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => setName(instance.name), [instance.name])
  const save = async (patch: { name?: string | null, icon?: string | null }) => {
    setError('')
    try { await saveInstance(patch) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try { await save({ icon: `file:${(await uploadFile(file)).id}` }) } finally { setBusy(false) }
  }
  return (
    <section>
      <p className="text-[13px] text-muted mb-3">名称和图标显示在登录页、浏览器标签和工作区菜单上。</p>
      <div className="flex items-center gap-3">
        <button onClick={() => input.current?.click()} title="更换图标" className="size-12 shrink-0 rounded-lg border border-line bg-surface flex items-center justify-center hover:border-line-strong">
          {busy ? <Spinner /> : <img src={iconUrl(instance.icon)} alt="" className="size-9 rounded object-contain" />}
        </button>
        <input ref={input} type="file" accept="image/*" hidden onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} />
        <input value={name} onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() !== instance.name) void save({ name }) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          placeholder="Myosotis" className="flex-1 min-w-0 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        {instance.icon && <Button size="sm" variant="ghost" onClick={() => void save({ icon: null })}>恢复默认图标</Button>}
      </div>
      {error && <div className="text-xs text-danger mt-2">{error}</div>}
    </section>
  )
}

/** Instance-wide reading settings (only the instance owner may change them). The body font also styles public and shared pages. */
export function Reading() {
  const prefs = usePrefs()
  const [error, setError] = useState('')
  const save = (patch: Partial<Prefs>) => { setError(''); savePrefs(patch).catch(e => setError(e instanceof Error ? e.message : '保存失败')) }
  const check = (key: 'mentionIcons' | 'treeFollow', label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={prefs[key]} onChange={e => save({ [key]: e.target.checked })} className="accent-[var(--accent)]" />
      {label}
    </label>
  )
  return (
    <section>
      <p className="text-[13px] text-muted mb-3">对这个实例的所有用户生效；正文字体也用于公开页面和分享页。每个人可以在「个人 / 偏好」里给自己的浏览器另设字体。</p>
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-sm">
          <span className="w-16 shrink-0 text-muted">正文字体</span>
          {(Object.keys(FONT_LABEL) as Prefs['font'][]).map(f => (
            <button key={f} onClick={() => save({ font: f })}
              className={cx('h-8 px-3 rounded-md border text-sm', prefs.font === f ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-soft hover:border-line-strong')}
              style={{ fontFamily: `var(--font-${f})` }}>{FONT_LABEL[f]}</button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="w-16 shrink-0 text-muted">集合成员</span>
          {(Object.keys(PEEK_MODE_LABEL) as Prefs['peekMode'][]).map(m => (
            <button key={m} onClick={() => save({ peekMode: m })}
              className={cx('h-8 px-3 rounded-md border text-sm', prefs.peekMode === m ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-soft hover:border-line-strong')}>{PEEK_MODE_LABEL[m]}</button>
          ))}
        </div>
        {check('mentionIcons', '内部链接前显示页面图标')}
        {check('treeFollow', '侧栏自动展开到当前页面')}
      </div>
      {error && <div className="text-xs text-danger mt-2">{error}</div>}
    </section>
  )
}
