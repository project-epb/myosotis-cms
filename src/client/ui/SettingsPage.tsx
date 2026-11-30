import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Copy, KeyRound, Trash2, LogOut, Globe, Search, Pencil, RefreshCw } from 'lucide-react'
import { api, uploadFile } from '../api'
import { DEFAULT_ICON, iconUrl, saveInstance, useInstance } from '../instance'
import { Button, Spinner, cx, formatTime } from './primitives'
import { ROLES, ROLE_HINT, ROLE_LABEL, aliasProblem, type Role } from '@/shared/model'
import { useTree } from '../store'
import { FONT_LABEL, PEEK_MODE_LABEL, savePrefs, setCustomFont, useCustomFont, usePrefs, type Prefs } from '../prefs'
import { PagePicker } from './PagePicker'

interface Token { id: string, name: string, scope: Role, rootId: string | null, createdAt: number, lastUsedAt: number | null }

export function SettingsPage() {
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24 space-y-14">
      <h1 className="font-serif text-2xl font-semibold tracking-wide">设置</h1>
      <Instance />
      <Reading />
      <Tokens />
      <PublicSites />
      <section>
        <h2 className="text-[15px] font-medium mb-1">文件</h2>
        <p className="text-[13px] text-muted">上传的图片和附件、孤儿文件清理都在<Link to="/files" className="text-accent hover:underline">文件管理</Link>里。</p>
      </section>
      <section>
        <Button variant="outline" onClick={async () => { await api('/api/auth/sign-out', { body: {} }); location.href = '/login' }}><LogOut size={14} /> 退出登录</Button>
      </section>
      <PoweredBy />
    </div>
  )
}

/** Name and icon shown in the sidebar, the login page and the browser tab. */
function Instance() {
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
      <h2 className="text-[15px] font-medium mb-1">站点</h2>
      <p className="text-[13px] text-muted mb-3">名称和图标显示在侧栏、登录页和浏览器标签上。</p>
      <div className="flex items-center gap-3">
        <button onClick={() => input.current?.click()} title="更换图标" className="size-12 shrink-0 rounded-lg border border-line bg-surface flex items-center justify-center hover:border-line-strong">
          {busy ? <Spinner /> : <img src={iconUrl(instance.icon)} alt="" className="size-9 rounded object-contain" />}
        </button>
        <input ref={input} type="file" accept="image/*" hidden onChange={e => { void upload(e.target.files?.[0]); e.target.value = '' }} />
        <input value={name} onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() !== instance.name) void save({ name }) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          placeholder="SILI cms" className="flex-1 min-w-0 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        {instance.icon && <Button size="sm" variant="ghost" onClick={() => void save({ icon: null })}>恢复默认图标</Button>}
      </div>
      {error && <div className="text-xs text-danger mt-2">{error}</div>}
    </section>
  )
}

/** Reading preferences. Font, icons and tree following sync across devices; the custom font stays on this one. */
function Reading() {
  const prefs = usePrefs()
  const custom = useCustomFont()
  const [draft, setDraft] = useState(custom)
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
      <h2 className="text-[15px] font-medium mb-1">阅读</h2>
      <p className="text-[13px] text-muted mb-3">字体和开关在所有设备上同步；自定义字体只对这台设备生效。</p>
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
          <span className="w-16 shrink-0 text-muted">自定义</span>
          <input value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => setCustomFont(draft)}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            placeholder='例如 HYWenHei, "Microsoft Yahei", sans-serif' spellCheck={false}
            className="flex-1 min-w-0 h-8 rounded-md border border-line bg-surface px-3 text-sm font-mono outline-none focus:border-accent" />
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

// Keeping this section is a licence term (ATTRIBUTION.md); removing it requires a commercial licence.
function PoweredBy() {
  return (
    <footer className="pt-6 border-t border-line text-[13px] text-muted space-y-1.5">
      <div className="flex items-center gap-2 text-ink">
        <img src={DEFAULT_ICON} alt="" className="size-5 rounded" />
        <a href="https://github.com/project-epb/sili-cms" target="_blank" rel="noopener" className="font-medium hover:underline">Powered by SILI cms</a>
        <span className="text-muted">· © dragon-fish 及 SILI cms 贡献者</span>
      </div>
      <p>借鉴 Notion 与 MediaWiki 的自托管知识库与无头 CMS：用 markdown 写作，页面可以层层嵌套、组成数据库，再通过 API 和 MCP 交给网站与 AI 使用。</p>
      <p>
        开源于 <a href="https://github.com/project-epb/sili-cms" target="_blank" rel="noopener" className="text-accent hover:underline">GitHub</a>，AGPL-3.0 许可，欢迎 star、反馈与 PR。最初为一部小说的设定集而写。
      </p>
    </footer>
  )
}

function Tokens() {
  const [tokens, setTokens] = useState<Token[]>([])
  const [name, setName] = useState('')
  const [scope, setScope] = useState<Role>('public_reader')
  const [rootId, setRootId] = useState('')
  const [freshScope, setFreshScope] = useState<Role>('public_reader')
  const workspaces = useTree().filter(n => !n.parentId)
  const wsTitle = (id: string | null) => id ? (workspaces.find(w => w.id === id)?.title || '未命名') : '全部工作区'
  const [fresh, setFresh] = useState<string | null>(null)
  const [freshName, setFreshName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [rotating, setRotating] = useState<string | null>(null)
  const load = () => api<Token[]>('/api/tokens').then(setTokens)
  useEffect(() => { void load() }, [])

  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><KeyRound size={15} /> API Token</h2>
      <p className="text-[13px] text-muted mb-4">
        网站用「公开读者」读 <code className="font-mono text-xs">/api/cms/*</code>（只有公开页面，不输出内部属性）。
        脚本和 AI 用 <code className="font-mono text-xs">/api/v1</code> 或 MCP（<code className="font-mono text-xs">/mcp</code>），能做什么由角色决定，修改会在历史里标出来源。
        可以把 token 限定在一个工作区。Token 只在创建时显示一次。
      </p>
      <div className="flex gap-2 mb-4">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="用途，比如 my-website" className="h-8 flex-1 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <select value={scope} onChange={e => setScope(e.target.value as Role)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm outline-none" title={ROLE_HINT[scope]}>
          {ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <select value={rootId} onChange={e => setRootId(e.target.value)} className="h-8 max-w-40 rounded-md border border-line bg-surface px-2 text-sm outline-none">
          <option value="">全部工作区</option>
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.title || '未命名'}</option>)}
        </select>
        <Button variant="solid" onClick={async () => { const r = await api<{ token: string }>('/api/tokens', { body: { name, scope, rootId: rootId || null } }); setFresh(r.token); setFreshScope(scope); setFreshName(name || '未命名'); setName(''); void load() }}>创建</Button>
      </div>
      <p className="text-xs text-muted -mt-2 mb-4">{ROLE_LABEL[scope]}：{ROLE_HINT[scope]}</p>
      {fresh && (
        <div className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 mb-4 text-sm">
          <div className="text-xs text-muted mb-1">「{freshName}」的新 Token（关闭页面后无法再次查看）</div>
          <div className="flex items-center gap-2">
            <code className="font-mono text-xs break-all flex-1">{fresh}</code>
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(fresh)}><Copy size={13} /> 复制</Button>
          </div>
          {freshScope !== 'public_reader' && (
            <div className="mt-2">
              <div className="text-xs text-muted mb-1">用 curl 调用（<a href="/api/v1" target="_blank" className="text-accent hover:underline">全部操作</a>）：</div>
              <code className="block font-mono text-xs break-all mb-2">{`curl -X POST ${location.origin}/api/v1/search -H "Authorization: Bearer ${fresh}" -d '{"query":"…"}'`}</code>
              <McpSnippet token={fresh} />
            </div>
          )}
        </div>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {tokens.map(t => editing === t.id
          ? <TokenEditor key={t.id} token={t} workspaces={workspaces} onDone={() => { setEditing(null); void load() }} />
          : (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="flex-1 min-w-24 truncate">{t.name}</span>
              <span className={cx('text-[11px] px-1.5 rounded', t.scope === 'public_reader' ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')} title={ROLE_HINT[t.scope]}>{ROLE_LABEL[t.scope]}</span>
              <span className="text-[11px] text-muted truncate max-w-28">{wsTitle(t.rootId)}</span>
              <span className="text-xs text-muted tabular-nums">创建于 {formatTime(t.createdAt)}</span>
              <span className="text-xs text-muted tabular-nums w-36 text-right">{t.lastUsedAt ? `最近使用 ${formatTime(t.lastUsedAt)}` : '从未使用'}</span>
              <div className="flex items-center gap-1">
                <Button size="sm" title="编辑" onClick={() => { setEditing(t.id); setRotating(null) }}><Pencil size={13} /></Button>
                {rotating === t.id
                  ? <Button size="sm" variant="danger" onClick={async () => {
                      const r = await api<{ token: string }>(`/api/tokens/${t.id}/rotate`, { body: {} })
                      setFresh(r.token); setFreshScope(t.scope); setFreshName(t.name); setRotating(null)
                    }}>旧密钥将失效，确认</Button>
                  : <Button size="sm" title="轮转密钥" onClick={() => setRotating(t.id)}><RefreshCw size={13} /></Button>}
                <Button size="sm" variant="danger" title="删除" onClick={async () => { await api(`/api/tokens/${t.id}`, { method: 'DELETE' }); void load() }}><Trash2 size={13} /></Button>
              </div>
            </li>
          ))}
        {!tokens.length && <li className="py-2 text-sm text-muted">还没有 Token</li>}
      </ul>
    </section>
  )
}


const MCP_CLIENTS = {
  claude: { label: 'Claude Code', hint: '在终端运行，对所有目录生效：', snippet: (url: string, auth: string) => `claude mcp add --transport http --scope user sili ${url} --header "Authorization: ${auth}"` },
  codex: { label: 'Codex', hint: '加到 ~/.codex/config.toml：', snippet: (url: string, auth: string) => `[mcp_servers.sili]\nurl = "${url}"\nhttp_headers = { Authorization = "${auth}" }` },
  cursor: { label: 'Cursor 等', hint: '加到 ~/.cursor/mcp.json（多数客户端通用这个格式）：', snippet: (url: string, auth: string) => JSON.stringify({ mcpServers: { sili: { url, headers: { Authorization: auth } } } }, null, 2) },
  opencode: { label: 'OpenCode', hint: '加到 opencode.json：', snippet: (url: string, auth: string) => JSON.stringify({ mcp: { sili: { type: 'remote', url, headers: { Authorization: auth } } } }, null, 2) },
}
type McpClient = keyof typeof MCP_CLIENTS

function McpSnippet({ token }: { token: string }) {
  const [client, setClient] = useState<McpClient>(() => (localStorage.getItem('sili.mcpClient') as McpClient) in MCP_CLIENTS ? localStorage.getItem('sili.mcpClient') as McpClient : 'claude')
  const pick = (c: McpClient) => { setClient(c); localStorage.setItem('sili.mcpClient', c) }
  const c = MCP_CLIENTS[client]
  const text = c.snippet(`${location.origin}/mcp`, `Bearer ${token}`)
  return (
    <>
      <div className="flex items-center gap-2 text-xs text-muted mb-1">
        接入到
        <select value={client} onChange={e => pick(e.target.value as McpClient)} className="h-6 rounded border border-line bg-surface px-1 text-xs outline-none">
          {Object.entries(MCP_CLIENTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <span>{c.hint}</span>
      </div>
      <div className="flex items-start gap-2">
        <pre className="font-mono text-xs whitespace-pre-wrap break-all flex-1">{text}</pre>
        <Button size="sm" onClick={() => void navigator.clipboard.writeText(text)}><Copy size={13} /></Button>
      </div>
    </>
  )
}

function TokenEditor({ token, workspaces, onDone }: { token: Token, workspaces: { id: string, title: string }[], onDone: () => void }) {
  const [name, setName] = useState(token.name)
  const [scope, setScope] = useState<Role>(token.scope)
  const [rootId, setRootId] = useState(token.rootId ?? '')
  const save = async () => { await api(`/api/tokens/${token.id}`, { method: 'PATCH', body: { name, scope, rootId: rootId || null } }); onDone() }
  return (
    <li className="py-2 space-y-1.5">
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') onDone() }} autoFocus className="h-8 flex-1 min-w-32 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <select value={scope} onChange={e => setScope(e.target.value as Role)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm outline-none" title={ROLE_HINT[scope]}>
          {ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <select value={rootId} onChange={e => setRootId(e.target.value)} className="h-8 max-w-40 rounded-md border border-line bg-surface px-2 text-sm outline-none">
          <option value="">全部工作区</option>
          {workspaces.map(w => <option key={w.id} value={w.id}>{w.title || '未命名'}</option>)}
        </select>
        <Button variant="solid" onClick={() => void save()}>保存</Button>
        <Button onClick={onDone}>取消</Button>
      </div>
      <p className="text-xs text-muted">{ROLE_LABEL[scope]}：{ROLE_HINT[scope]}。保存后立即生效，密钥不变。</p>
    </li>
  )
}

interface SiteSettings { home?: string, index?: boolean, canonical?: string }

/** Per-workspace public site settings, stored as sys.site on the workspace's root page. */
function PublicSites() {
  const tree = useTree()
  const workspaces = tree.filter(n => !n.parentId)
  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><Globe size={15} /> 公开站点</h2>
      <p className="text-[13px] text-muted mb-4">
        可见性为「公开」的页面可以在 <code className="font-mono text-xs">/s/&lt;工作区&gt;/&lt;页面 slug&gt;</code> 直接浏览（只读）。这里设置工作区的首页，
        以及是否允许搜索引擎收录（默认不允许）；如果这些页面在你自己的网站上也有，填上 canonical 地址模板，搜索引擎会把权重算给你的网站。
      </p>
      <div className="space-y-3">{workspaces.map(w => <SiteRow key={w.id} root={w} tree={tree} />)}</div>
    </section>
  )
}

function SiteRow({ root, tree }: { root: { id: string, title: string, visibility: string }, tree: { id: string, parentId: string | null, title: string, visibility: string }[] }) {
  const [site, setSite] = useState<SiteSettings | null>(null)
  const [seg, setSeg] = useState(root.id)
  const [saving, setSaving] = useState(false)
  const [picking, setPicking] = useState(false)
  const [alias, setAlias] = useState<string | null>(null)
  const [aliasInput, setAliasInput] = useState('')
  const [aliasError, setAliasError] = useState('')
  const claim = async () => {
    const v = aliasInput.trim().toLowerCase()
    const problem = aliasProblem(v)
    if (problem) { setAliasError(problem); return }
    try {
      const r = await api<{ alias: string }>(`/api/workspaces/${root.id}/alias`, { method: 'PUT', body: { alias: v } })
      setAlias(r.alias); setSeg(r.alias); setAliasError('')
    } catch (e) { setAliasError(e instanceof Error ? e.message : '申请失败') }
  }
  const release = async () => {
    await api(`/api/workspaces/${root.id}/alias`, { method: 'DELETE' })
    setAlias(null); setAliasInput(''); setSeg(root.id)
  }
  useEffect(() => {
    void api<{ slots: { props?: Record<string, unknown> } }>(`/api/pages/${root.id}`).then(d => setSite((d.slots.props?.['sys.site'] as SiteSettings) ?? {}))
    void api<{ alias: string | null }>(`/api/workspaces/${root.id}/alias`).then(a => { setAlias(a.alias); setAliasInput(a.alias ?? ''); setSeg(a.alias ?? root.id) })
  }, [root.id])
  // Public pages of this workspace, the candidates for its home page.
  const publicPages = useMemo(() => {
    const kids = new Map<string | null, typeof tree>()
    for (const n of tree) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n])
    const out: typeof tree = []
    const walk = (n: typeof tree[number]) => { if (n.visibility === 'public') out.push(n); (kids.get(n.id) ?? []).forEach(walk) }
    walk(tree.find(n => n.id === root.id)!)
    return out
  }, [tree, root.id])
  const publicIds = useMemo(() => new Set(publicPages.map(p => p.id)), [publicPages])
  const save = async (next: SiteSettings) => {
    setSite(next); setSaving(true)
    try {
      const d = await api<{ shas: Record<string, string>, slots: { props?: Record<string, unknown> } }>(`/api/pages/${root.id}`)
      await api(`/api/pages/${root.id}`, { method: 'PUT', body: { base: d.shas, slots: { props: { ...d.slots.props, 'sys.site': next } } } })
    } finally { setSaving(false) }
  }
  if (!site) return null
  const homeId = site.home ?? root.id
  const homeOk = publicPages.some(p => p.id === homeId)
  return (
    <div className="rounded-lg border border-line p-3 text-sm space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium mr-auto">{root.title || '未命名'}</span>
        <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!!site.index} onChange={e => void save({ ...site, index: e.target.checked })} className="accent-[var(--accent)]" /> 允许搜索引擎收录</label>
        {saving && <Spinner />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted shrink-0">别名</span>
        <span className="text-xs text-muted font-mono">/s/</span>
        <input value={aliasInput} onChange={e => { setAliasInput(e.target.value.toLowerCase()); setAliasError('') }} onKeyDown={e => { if (e.key === 'Enter') void claim() }}
          placeholder="至少 3 个字符，如 wiki" className="h-8 w-40 rounded-md border border-line bg-surface px-2.5 text-sm font-mono outline-none focus:border-accent" />
        <Button size="sm" variant="outline" disabled={aliasInput === (alias ?? '') || !aliasInput} onClick={() => void claim()}>{alias ? '修改' : '申请'}</Button>
        {alias && <Button size="sm" onClick={() => void release()}>释放</Button>}
        {aliasError && <span className="text-xs text-danger">{aliasError}</span>}
        {!aliasError && <span className="text-[11px] text-muted">全站唯一，先到先得；每个工作区一个</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted shrink-0">首页</span>
        <Button size="sm" variant="outline" onClick={() => setPicking(true)} title="从这个工作区的公开页面中搜索">
          <Search size={13} /> {site.home ? (tree.find(n => n.id === site.home)?.title || '未命名') : `${root.title || '未命名'}（根页面）`}
        </Button>
        {site.home && <Button size="sm" onClick={() => void save({ ...site, home: undefined })}>恢复为根页面</Button>}
        <PagePicker open={picking} onClose={() => setPicking(false)} title="选择首页" placeholder="搜索这个工作区的公开页面…"
          filter={n => publicIds.has(n.id)} onPick={id => { setPicking(false); void save({ ...site, home: id === root.id ? undefined : id }) }} />
      </div>
      <input defaultValue={site.canonical ?? ''} onBlur={e => { if (e.target.value !== (site.canonical ?? '')) void save({ ...site, canonical: e.target.value.trim() || undefined }) }}
        placeholder="canonical 地址模板，可选，如 https://example.com/wiki/{slug}" className="w-full h-8 rounded-md border border-line bg-surface px-2.5 text-xs font-mono outline-none focus:border-accent" />
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {homeOk
          ? <a href={`/s/${encodeURIComponent(seg)}`} target="_blank" className="text-accent hover:underline">{location.origin}/s/{seg}</a>
          : <span className="text-[#c58a3a]">首页不是公开页面，打开站点首页会是 404；其他公开页面仍可通过各自地址访问</span>}
        <span className="text-muted">{publicPages.length} 个公开页面</span>
      </div>
    </div>
  )
}
