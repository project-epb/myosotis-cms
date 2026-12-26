import { useEffect, useRef, useState } from 'react'
import { fileRef } from '@/shared/file-ref'
import { uploadFile } from '../../api'
import { iconUrl, saveInstance, saveTsxMode, useInstance, type TsxMode } from '../../instance'
import { withFreshApi } from '../Reauth'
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
    try { await save({ icon: fileRef(await uploadFile(file)) }) } finally { setBusy(false) }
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

const MODES: { mode: TsxMode, label: string, hint: string }[] = [
  { mode: 'off', label: '关闭', hint: 'React 组件页面不运行，只显示源码。' },
  { mode: 'review', label: '审核', hint: '运行最后一个通过审核的版本。你在编辑器里的修改自动通过；agent 和其他成员的修改要你审核。' },
  { mode: 'dangerously-full-access', label: '完全放开（危险）', hint: '最新保存的代码立即生效，包括 agent 写的。代码以读者的登录态运行，能做任何事。' },
]

/**
 * TSX_MODE (spec: 2026-12-21-page-components). Saving needs a fresh sign-in; "follow the environment" clears
 * the setting so the deployment's TSX_MODE decides again.
 */
export function TsxModeSetting() {
  const { code } = useInstance()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (mode: TsxMode | null) => {
    setError(''); setBusy(true)
    try { await withFreshApi(() => saveTsxMode(mode)) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') } finally { setBusy(false) }
  }
  return (
    <section className="mt-10">
      <h3 className="text-sm font-medium mb-1">React 组件（TSX_MODE）</h3>
      <p className="text-[13px] text-muted mb-3">
        组件直接在页面上运行，带着读者的登录态。当前：<b>{code.mode}</b>
        （{code.from === 'setting' ? '来自这里的设置' : code.from === 'env' ? '来自环境变量' : '默认'}）。修改需要重新验证身份。
      </p>
      {code.safe && <p className="text-[13px] text-danger mb-3">环境变量 SAFE_MODE=true：整个实例处于安全模式，任何用户代码都不运行，这里的设置暂不生效。</p>}
      <div className="space-y-2">
        {MODES.map(m => (
          <label key={m.mode} className={`flex gap-3 items-start rounded-lg border p-3 cursor-pointer ${code.mode === m.mode ? 'border-accent' : 'border-line'} ${busy ? 'opacity-60' : ''}`}>
            <input type="radio" name="tsx-mode" className="mt-1" disabled={busy} checked={code.mode === m.mode} onChange={() => void save(m.mode)} />
            <span>
              <span className={`text-sm ${m.mode === 'dangerously-full-access' ? 'text-danger' : ''}`}>{m.label}</span>
              <span className="block text-[13px] text-muted">{m.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {code.from === 'setting' && <Button size="sm" className="mt-2" disabled={busy} onClick={() => void save(null)}>改回跟随环境变量</Button>}
      {error && <div className="text-xs text-danger mt-2">{error}</div>}
    </section>
  )
}
