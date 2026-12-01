import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { api } from '../../api'
import { Button, cx } from '../primitives'
import { PEEK_MODE_LABEL, savePrefs, setCustomFont, useCustomFont, usePrefs, type Prefs } from '../../prefs'
import type { Me } from './nav'

/** The signed-in person's habits (synced) and this browser's custom font. */
export function Preferences() {
  const prefs = usePrefs()
  const custom = useCustomFont()
  const [draft, setDraft] = useState(custom)
  const [error, setError] = useState('')
  const save = (patch: Partial<Prefs>) => { setError(''); savePrefs(patch).catch(e => setError(e instanceof Error ? e.message : '保存失败')) }
  return (
    <section className="space-y-8">
      <div>
        <p className="text-[13px] text-muted mb-3">只影响你自己，在你登录的所有设备上同步。</p>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-16 shrink-0 text-muted">集合成员</span>
            {(Object.keys(PEEK_MODE_LABEL) as Prefs['peekMode'][]).map(m => (
              <button key={m} onClick={() => save({ peekMode: m })}
                className={cx('h-8 px-3 rounded-md border text-sm', prefs.peekMode === m ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-soft hover:border-line-strong')}>{PEEK_MODE_LABEL[m]}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={prefs.treeFollow} onChange={e => save({ treeFollow: e.target.checked })} className="accent-[var(--accent)]" />
            侧栏自动展开到当前页面
          </label>
        </div>
        {error && <div className="text-xs text-danger mt-2">{error}</div>}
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
    <section className="space-y-4">
      <dl className="grid grid-cols-[4rem_1fr] gap-y-2 text-sm">
        <dt className="text-muted">名称</dt><dd className="truncate">{me.name}</dd>
        <dt className="text-muted">邮箱</dt><dd className="truncate">{me.email}</dd>
      </dl>
      <Button variant="outline" onClick={async () => { await api('/api/auth/sign-out', { body: {} }); location.href = '/login' }}><LogOut size={14} /> 退出登录</Button>
    </section>
  )
}
