import { useEffect, useState } from 'react'
import { Copy, KeyRound, Trash2, RefreshCw, LogOut } from 'lucide-react'
import { api, type FileRow } from '../api'
import { Button, cx, formatTime } from './primitives'

interface Token { id: string, name: string, scope: 'cms' | 'agent', createdAt: number, lastUsedAt: number | null }

export function SettingsPage() {
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-8 sm:pt-16 pb-24 space-y-14">
      <h1 className="font-serif text-2xl font-semibold tracking-wide">设置</h1>
      <Tokens />
      <Orphans />
      <section>
        <Button variant="outline" onClick={async () => { await api('/api/auth/sign-out', { body: {} }); location.href = '/login' }}><LogOut size={14} /> 退出登录</Button>
      </section>
    </div>
  )
}

function Tokens() {
  const [tokens, setTokens] = useState<Token[]>([])
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'cms' | 'agent'>('cms')
  const [freshScope, setFreshScope] = useState<'cms' | 'agent'>('cms')
  const [fresh, setFresh] = useState<string | null>(null)
  const load = () => api<Token[]>('/api/tokens').then(setTokens)
  useEffect(() => { void load() }, [])

  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><KeyRound size={15} /> CMS API Token</h2>
      <p className="text-[13px] text-muted mb-4">
        「网站」token 用于 <code className="font-mono text-xs">/api/cms/*</code>，只能读取已发布的内容，不输出内部属性。
        「AI 助手」token 用于 MCP（<code className="font-mono text-xs">/mcp</code>），可以读写全部页面，修改会在历史里标出来源。Token 只在创建时显示一次。
      </p>
      <div className="flex gap-2 mb-4">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="用途，比如 epb-universe" className="h-8 flex-1 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <select value={scope} onChange={e => setScope(e.target.value as 'cms' | 'agent')} className="h-8 rounded-md border border-line bg-surface px-2 text-sm outline-none">
          <option value="cms">网站（只读）</option>
          <option value="agent">AI 助手（读写）</option>
        </select>
        <Button variant="solid" onClick={async () => { const r = await api<{ token: string }>('/api/tokens', { body: { name, scope } }); setFresh(r.token); setFreshScope(scope); setName(''); void load() }}>创建</Button>
      </div>
      {fresh && (
        <div className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 mb-4 text-sm">
          <div className="text-xs text-muted mb-1">新 Token（关闭页面后无法再次查看）</div>
          <div className="flex items-center gap-2">
            <code className="font-mono text-xs break-all flex-1">{fresh}</code>
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(fresh)}><Copy size={13} /> 复制</Button>
          </div>
          {freshScope === 'agent' && (
            <div className="mt-2">
              <div className="text-xs text-muted mb-1">在 Claude Code 里接入：</div>
              <div className="flex items-center gap-2">
                <code className="font-mono text-xs break-all flex-1">{`claude mcp add --transport http sili ${location.origin}/mcp --header "Authorization: Bearer ${fresh}"`}</code>
                <Button size="sm" onClick={() => void navigator.clipboard.writeText(`claude mcp add --transport http sili ${location.origin}/mcp --header "Authorization: Bearer ${fresh}"`)}><Copy size={13} /></Button>
              </div>
            </div>
          )}
        </div>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {tokens.map(t => (
          <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="flex-1 truncate">{t.name}</span>
            <span className={cx('text-[11px] px-1.5 rounded', t.scope === 'agent' ? 'bg-accent-soft text-accent' : 'bg-sunken text-muted')}>{t.scope === 'agent' ? 'AI 助手' : '网站'}</span>
            <span className="text-xs text-muted tabular-nums">创建于 {formatTime(t.createdAt)}</span>
            <span className="text-xs text-muted tabular-nums w-36 text-right">{t.lastUsedAt ? `最近使用 ${formatTime(t.lastUsedAt)}` : '从未使用'}</span>
            <Button size="sm" variant="danger" onClick={async () => { await api(`/api/tokens/${t.id}`, { method: 'DELETE' }); void load() }}><Trash2 size={13} /></Button>
          </li>
        ))}
        {!tokens.length && <li className="py-2 text-sm text-muted">还没有 Token</li>}
      </ul>
    </section>
  )
}

function Orphans() {
  const [files, setFiles] = useState<FileRow[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const load = () => api<FileRow[]>('/api/orphans').then(f => { setFiles(f); setPicked(new Set()) })
  useEffect(() => { void load() }, [])

  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1">孤儿文件</h2>
      <p className="text-[13px] text-muted mb-4">当前版本和所有历史版本都不再引用的文件。系统只负责列出，不会自动删除。刚上传、还没保存进页面的文件一小时内不算孤儿。</p>
      <div className="flex gap-2 mb-4">
        <Button variant="outline" disabled={busy} onClick={async () => { setBusy(true); await api('/api/orphans/sweep', { body: {} }); await load(); setBusy(false) }}><RefreshCw size={13} /> 立即扫描</Button>
        <Button variant="danger" disabled={!picked.size} onClick={async () => { await api('/api/orphans/delete', { body: { ids: [...picked] } }); void load() }}><Trash2 size={13} /> 删除所选（{picked.size}）</Button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
        {files.map(f => (
          <label key={f.id} className="rounded-lg border border-line bg-surface overflow-hidden cursor-pointer">
            <div className="aspect-square bg-sunken">{f.mime.startsWith('image/') && <img src={`/files/${f.id}`} className="w-full h-full object-cover" alt="" />}</div>
            <div className="px-2 py-1.5 text-xs flex items-center gap-1.5">
              <input type="checkbox" checked={picked.has(f.id)} onChange={() => setPicked(s => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n })} className="accent-[var(--accent)]" />
              <span className="truncate">{f.name}</span>
            </div>
          </label>
        ))}
      </div>
      {!files.length && <div className="text-sm text-muted">没有孤儿文件</div>}
    </section>
  )
}
