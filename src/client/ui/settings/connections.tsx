import { useEffect, useState } from 'react'
import { Pencil, Unplug } from 'lucide-react'
import { api } from '../../api'
import { Button, ConfirmModal, cx, formatTime } from '../primitives'
import { TOKEN_CAP_LABEL, type TokenCap } from '@/shared/model'
import { useWorkspaces } from '../../store'
import { SCOPE_TEXT } from '../ConsentPage'
import { TokenForm, scopeText } from './tokens'

interface Connection {
  clientId: string
  name: string
  host: string | null
  scopes: string[]
  consentedAt: number | null
  /** What it may do with content; null for apps that only sign you in. */
  grant: { cap: TokenCap, workspaceIds: string[] | null, pageId: string | null, pageTitle: string | null, lastUsedAt: number | null } | null
}

/** Apps the person authorized through OAuth, with what each may do; like Notion's connections (spec: 2026-12-20-oauth-and-passkey). */
export function Connections() {
  const all = useWorkspaces()
  const [list, setList] = useState<Connection[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<Connection | null>(null)
  const load = () => api<Connection[]>('/api/me/connections').then(setList)
  useEffect(() => { void load() }, [])

  return (
    <section>
      <p className="text-[13px] text-muted mb-3">通过「用本站登录」或 MCP 授权的应用。修改权限立即生效；撤销后应用需要重新授权。</p>
      <ul className="divide-y divide-line border-y border-line">
        {list.map(c => (
          <li key={c.clientId} className="py-2 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex-1 min-w-24 truncate">{c.name}{c.host && <span className="text-xs text-muted"> · {c.host}</span>}</span>
              {c.grant
                ? <>
                    <span className={cx('text-[11px] px-1.5 rounded', c.grant.cap === 'public' ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')}>{TOKEN_CAP_LABEL[c.grant.cap]}</span>
                    <span className="text-[11px] text-muted truncate max-w-40" title={scopeText(c.grant, all)}>{scopeText(c.grant, all)}</span>
                  </>
                : <span className="text-[11px] text-muted" title={c.scopes.map(s => SCOPE_TEXT[s] ?? s).join('、')}>仅登录</span>}
              {c.consentedAt && <span className="text-xs text-muted tabular-nums">授权于 {formatTime(c.consentedAt)}</span>}
              {c.grant && <span className="text-xs text-muted tabular-nums">{c.grant.lastUsedAt ? `最近使用 ${formatTime(c.grant.lastUsedAt)}` : '从未使用'}</span>}
              <div className="flex items-center gap-1">
                {c.grant && <Button size="sm" title="修改权限" onClick={() => setEditing(editing === c.clientId ? null : c.clientId)}><Pencil size={13} /></Button>}
                <Button size="sm" variant="danger" title="撤销授权" onClick={() => setRevoking(c)}><Unplug size={13} /></Button>
              </div>
            </div>
            {editing === c.clientId && c.grant && (
              <div className="mt-3">
                <TokenForm app init={{ name: '', ...c.grant }} submitLabel="保存" onCancel={() => setEditing(null)}
                  onSubmit={async v => {
                    await api(`/api/me/connections/${encodeURIComponent(c.clientId)}`, { method: 'PATCH', body: { cap: v.cap, workspaceIds: v.workspaceIds, pageId: v.pageId } })
                    setEditing(null)
                    void load()
                  }} />
              </div>
            )}
          </li>
        ))}
        {!list.length && <li className="py-2 text-sm text-muted">还没有授权过应用</li>}
      </ul>
      <ConfirmModal open={!!revoking} title="撤销授权" confirmLabel="撤销" onClose={() => setRevoking(null)}
        onConfirm={async () => { await api(`/api/me/connections/${encodeURIComponent(revoking!.clientId)}`, { method: 'DELETE' }); void load() }}>
        「{revoking?.name}」会立即失去访问权限，再次使用时需要重新授权。
      </ConfirmModal>
    </section>
  )
}
