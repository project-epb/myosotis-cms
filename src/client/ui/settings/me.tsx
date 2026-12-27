import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { api, ApiError } from '../../api'
import { Button, cx } from '../primitives'
import { PEEK_MODE_LABEL, WHEEL_MODE_LABEL, savePrefs, setCustomFont, setWheelMode, useCustomFont, usePrefs, useWheelMode, type Prefs, type WheelMode } from '../../prefs'
import { reloadMe, type Me } from '../../me'
import { clearBodyCopies } from '../../room'
import { clearLeftovers } from '../../leftover'
import { clearCopies } from '../../localCopy'
import { Tokens } from './tokens'
import { SignInMethods } from './signin'
import { Connections } from './connections'

const choice = (on: boolean) => cx('h-8 px-3 rounded-md border text-sm', on ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-soft hover:border-line-strong')

/** The signed-in person's habits (synced), and this browser's wheel and custom font. */
export function Preferences() {
  const prefs = usePrefs()
  const custom = useCustomFont()
  const wheel = useWheelMode()
  const [draft, setDraft] = useState(custom)
  const [error, setError] = useState('')
  const save = (patch: Partial<Prefs>) => { setError(''); savePrefs(patch).catch(e => setError(e instanceof Error ? e.message : '保存失败')) }
  return (
    <section className="space-y-8">
      <div>
        <p className="text-[13px] text-muted mb-3">只影响你自己，在你登录的所有设备上同步。</p>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-16 shrink-0 text-muted">页面链接</span>
            {(Object.keys(PEEK_MODE_LABEL) as Prefs['peekMode'][]).map(m => (
              <button key={m} onClick={() => save({ peekMode: m })} className={choice(prefs.peekMode === m)}>{PEEK_MODE_LABEL[m]}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={prefs.treeFollow} onChange={e => save({ treeFollow: e.target.checked })} className="accent-[var(--myo-accent)]" />
            侧栏自动展开到当前页面
          </label>
        </div>
        {error && <div className="text-xs text-danger mt-2">{error}</div>}
      </div>
      <div>
        <h2 className="text-[15px] font-medium mb-1">白板和关系图的滚轮</h2>
        <p className="text-[13px] text-muted mb-3">只对这台浏览器生效。自动识别时，鼠标滚轮缩放，Mac 触控板双指滑动移动画布。鼠标用了 Mos 之类的平滑滚动软件，会被认成触控板，请选「总是缩放」。双指张合始终是缩放。</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(WHEEL_MODE_LABEL) as WheelMode[]).map(m => <button key={m} aria-pressed={wheel === m} onClick={() => setWheelMode(m)} className={choice(wheel === m)}>{WHEEL_MODE_LABEL[m]}</button>)}
        </div>
      </div>
      <div>
        <h2 className="text-[15px] font-medium mb-1">本机字体</h2>
        <p className="text-[13px] text-muted mb-3">只对这台浏览器生效，覆盖工作区设定的正文字体。填 CSS font-family，留空则跟随工作区。</p>
        <input value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => setCustomFont(draft)}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          placeholder='例如 HYWenHei, "Microsoft Yahei", sans-serif' spellCheck={false}
          className="w-full h-8 rounded-md border border-line bg-surface px-3 text-sm font-mono outline-none focus:border-accent" />
      </div>
    </section>
  )
}

export function Account({ me }: { me: Me }) {
  return (
    <section className="space-y-8">
      <AccountName me={me} />
      <PasswordForm />
      <SignInMethods />
      <div>
        <h2 className="text-[15px] font-medium mb-1">API Token</h2>
        <Tokens />
      </div>
      <div>
        <h2 className="text-[15px] font-medium mb-1">已连接的应用</h2>
        <Connections />
      </div>
      <div>
        <Button variant="outline" onClick={async () => { await api('/api/auth/sign-out', { body: {} }); await Promise.all([clearBodyCopies(), clearCopies()]); clearLeftovers(); location.href = '/login' }}><LogOut size={14} /> 退出登录</Button>
      </div>
    </section>
  )
}

const authMessage = (e: unknown, fallback: string) => (e instanceof ApiError ? (e.body as { message?: string } | null)?.message : undefined) ?? fallback

function AccountName({ me }: { me: Me }) {
  const [name, setName] = useState(me.name)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const save = async () => {
    const v = name.trim()
    if (v === me.name) return
    setError(''); setSaved(false)
    if (!v) { setError('名称不能为空'); return }
    try { await api('/api/auth/update-user', { body: { name: v } }); reloadMe(); setSaved(true) } catch (e) { setError(authMessage(e, '保存失败')) }
  }
  return (
    <dl className="grid grid-cols-[4rem_1fr] items-center gap-y-3 text-sm">
      <dt className="text-muted">名称</dt>
      <dd>
        <input value={name} maxLength={40} onChange={e => { setName(e.target.value); setSaved(false) }} onBlur={() => void save()}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className="w-full max-w-xs h-8 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        {error && <div className="text-xs text-danger mt-1">{error}</div>}
        {saved && <div className="text-xs text-muted mt-1">已保存</div>}
      </dd>
      <dt className="text-muted">邮箱</dt><dd className="truncate">{me.email}</dd>
    </dl>
  )
}

/** Changing the password signs out every other session: it is usually done because the old one may have leaked. */
function PasswordForm() {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const problem = !next ? '' : next.length < 8 ? '新密码至少 8 位' : again && again !== next ? '两次输入的新密码不一致' : ''
  const ready = !!current && next.length >= 8 && again === next
  const submit = async () => {
    if (!ready) return
    setBusy(true); setError(''); setDone(false)
    try {
      await api('/api/auth/change-password', { body: { currentPassword: current, newPassword: next, revokeOtherSessions: true } })
      setCurrent(''); setNext(''); setAgain(''); setDone(true)
    } catch (e) {
      const code = e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined
      setError(code === 'INVALID_PASSWORD' ? '当前密码不正确' : authMessage(e, '修改失败'))
    } finally { setBusy(false) }
  }
  const field = 'w-full max-w-xs h-8 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent'
  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }}>
      <h2 className="text-[15px] font-medium mb-1">修改密码</h2>
      <p className="text-[13px] text-muted mb-3">修改后，你在其他设备上的登录会失效，这台设备保持登录。</p>
      <div className="space-y-2">
        <input type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} placeholder="当前密码" className={cx(field, 'block')} />
        <input type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} placeholder="新密码（至少 8 位）" className={cx(field, 'block')} />
        <input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} placeholder="再输一遍新密码" className={cx(field, 'block')} />
      </div>
      {(problem || error) && <div className="text-xs text-danger mt-2">{problem || error}</div>}
      {done && <div className="text-xs text-muted mt-2">密码已修改</div>}
      <Button type="submit" variant="solid" disabled={busy || !ready} className="mt-3">{busy ? '修改中…' : '修改密码'}</Button>
    </form>
  )
}
