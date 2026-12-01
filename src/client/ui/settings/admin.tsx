import { useEffect, useRef, useState } from 'react'
import { uploadFile } from '../../api'
import { iconUrl, saveInstance, useInstance } from '../../instance'
import { Button, Spinner } from '../primitives'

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
