import { useEffect, useState } from 'react'
import { Copy, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { Button, ConfirmModal, formatTime } from '../primitives'

interface App { clientId: string, name: string, icon: string | null, redirectUris: string[], createdAt: number | null }
type AppInput = { name: string, redirectUris: string[] }

const field = 'w-full rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent'

/**
 * The owner's own sites that sign in with this instance (OIDC, confidential clients). MCP clients register
 * themselves and show up only on the account page once authorized.
 */
export function Apps() {
  const [apps, setApps] = useState<App[]>([])
  const [formKey, setFormKey] = useState(0)
  const [fresh, setFresh] = useState<{ name: string, clientId?: string, clientSecret: string } | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [rotating, setRotating] = useState<App | null>(null)
  const [deleting, setDeleting] = useState<App | null>(null)
  const load = () => api<App[]>('/api/admin/apps').then(setApps)
  useEffect(() => { void load() }, [])
  const issuer = `${location.origin}/api/auth`

  return (
    <section className="space-y-4">
      <p className="text-[13px] text-muted">
        让你自己的网站「用本站登录」：标准 OpenID Connect 授权码流程（带 PKCE）。发现地址是 <code className="font-mono text-xs select-all">{issuer}/.well-known/openid-configuration</code>。
        应用默认只拿到身份；请求 <code className="font-mono text-xs">content</code> scope 时，授权页会让你选它能访问哪些内容。
      </p>
      <div className="rounded-lg border border-line p-3">
        <AppForm key={formKey} init={{ name: '', redirectUris: [] }} submitLabel="创建应用" onSubmit={async v => {
          const r = await api<{ clientId: string, clientSecret: string }>('/api/admin/apps', { body: v })
          setFresh({ name: v.name, ...r })
          setFormKey(k => k + 1)
          void load()
        }} />
      </div>
      {fresh && (
        <div className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm space-y-1">
          <div className="text-xs text-muted">「{fresh.name}」的凭据（密钥关闭页面后无法再次查看）</div>
          {fresh.clientId && <Secret label="Client ID" value={fresh.clientId} />}
          <Secret label="Client Secret" value={fresh.clientSecret} />
        </div>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {apps.map(a => editing === a.clientId
          ? (
            <li key={a.clientId} className="py-3">
              <AppForm init={a} submitLabel="保存" onCancel={() => setEditing(null)} onSubmit={async v => {
                await api(`/api/admin/apps/${encodeURIComponent(a.clientId)}`, { method: 'PATCH', body: v })
                setEditing(null)
                void load()
              }} />
            </li>
          )
          : (
            <li key={a.clientId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="flex-1 min-w-24 truncate">{a.name}</span>
              <code className="font-mono text-[11px] text-muted select-all">{a.clientId}</code>
              <span className="text-[11px] text-muted truncate max-w-48" title={a.redirectUris.join('\n')}>{a.redirectUris[0]}{a.redirectUris.length > 1 ? ` 等 ${a.redirectUris.length} 个` : ''}</span>
              {a.createdAt && <span className="text-xs text-muted tabular-nums">创建于 {formatTime(a.createdAt)}</span>}
              <div className="flex items-center gap-1">
                <Button size="sm" title="编辑" onClick={() => setEditing(a.clientId)}><Pencil size={13} /></Button>
                <Button size="sm" title="轮转密钥" onClick={() => setRotating(a)}><RefreshCw size={13} /></Button>
                <Button size="sm" variant="danger" title="删除" onClick={() => setDeleting(a)}><Trash2 size={13} /></Button>
              </div>
            </li>
          ))}
        {!apps.length && <li className="py-2 text-sm text-muted">还没有应用</li>}
      </ul>
      <ConfirmModal open={!!rotating} title="轮转密钥" confirmLabel="轮转" onClose={() => setRotating(null)} onConfirm={async () => {
        const r = await api<{ clientSecret: string }>(`/api/admin/apps/${encodeURIComponent(rotating!.clientId)}/rotate`, { body: {} })
        setFresh({ name: rotating!.name, clientSecret: r.clientSecret })
      }}>
        将为「{rotating?.name}」生成新密钥，旧密钥立即失效，应用需要换成新密钥才能继续登录用户。
      </ConfirmModal>
      <ConfirmModal open={!!deleting} title="删除应用" confirmLabel="删除" onClose={() => setDeleting(null)} onConfirm={async () => {
        await api(`/api/admin/apps/${encodeURIComponent(deleting!.clientId)}`, { method: 'DELETE' })
        void load()
      }}>
        删除「{deleting?.name}」后，它不能再用本站登录，已有的授权一并失效。此操作无法撤销。
      </ConfirmModal>
    </section>
  )
}

function Secret({ label, value }: { label: string, value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted w-24 shrink-0">{label}</span>
      <code className="font-mono text-xs break-all flex-1">{value}</code>
      <Button size="sm" onClick={() => void navigator.clipboard.writeText(value)}><Copy size={13} /></Button>
    </div>
  )
}

function AppForm({ init, submitLabel, onSubmit, onCancel }: { init: AppInput, submitLabel: string, onSubmit: (v: AppInput) => Promise<void>, onCancel?: () => void }) {
  const [name, setName] = useState(init.name)
  const [uris, setUris] = useState(init.redirectUris.join('\n'))
  const [error, setError] = useState('')
  const submit = async () => {
    setError('')
    try { await onSubmit({ name, redirectUris: uris.split('\n').map(u => u.trim()).filter(Boolean) }) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  return (
    <div className="space-y-2">
      <input value={name} onChange={e => setName(e.target.value)} placeholder="应用名称，比如 Only Chat" className={`${field} h-8`} />
      <textarea value={uris} onChange={e => setUris(e.target.value)} rows={2} spellCheck={false}
        placeholder={'回调地址，一行一个，比如\nhttps://chat.example.com/api/auth/callback/myocms'} className={`${field} py-1.5 font-mono text-xs`} />
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button variant="solid" onClick={() => void submit()}>{submitLabel}</Button>
        {onCancel && <Button onClick={onCancel}>取消</Button>}
      </div>
    </div>
  )
}
