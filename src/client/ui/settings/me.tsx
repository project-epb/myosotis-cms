import { useState } from 'react'
import { LogOut } from 'lucide-react'
import { api } from '../../api'
import { Button } from '../primitives'
import { setCustomFont, useCustomFont } from '../../prefs'
import type { Me } from './nav'

/** A font for this browser only; it overrides the instance's body font and depends on the fonts installed here. */
export function CustomFont() {
  const custom = useCustomFont()
  const [draft, setDraft] = useState(custom)
  return (
    <section>
      <p className="text-[13px] text-muted mb-3">只对这台浏览器生效，会覆盖网站设定的正文字体。填 CSS font-family，留空则跟随网站设定。</p>
      <div className="flex items-center gap-2 text-sm">
        <span className="w-16 shrink-0 text-muted">正文字体</span>
        <input value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => setCustomFont(draft)}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          placeholder='例如 HYWenHei, "Microsoft Yahei", sans-serif' spellCheck={false}
          className="flex-1 min-w-0 h-8 rounded-md border border-line bg-surface px-3 text-sm font-mono outline-none focus:border-accent" />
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
