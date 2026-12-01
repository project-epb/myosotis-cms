import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Copy, KeyRound, Trash2, LogOut, Globe, Search, Pencil, RefreshCw, Users, Link2 } from 'lucide-react'
import { api, uploadFile } from '../api'
import { DEFAULT_ICON, iconUrl, saveInstance, useInstance } from '../instance'
import { Button, Spinner, cx, formatTime } from './primitives'
import { MEMBER_ROLE_LABEL, TOKEN_CAPS, TOKEN_CAP_HINT, TOKEN_CAP_LABEL, aliasProblem, type MemberRole, type TokenCap } from '@/shared/model'
import { loadWorkspaces, useCurrentWorkspace, useTree, wsApi } from '../store'
import { FONT_LABEL, PEEK_MODE_LABEL, savePrefs, setCustomFont, useCustomFont, usePrefs, type Prefs } from '../prefs'
import { PagePicker } from './PagePicker'
import { PageIcon } from './doc/PageMedia'

interface Token { id: string, name: string, cap: TokenCap, pageId: string | null, createdAt: number, lastUsedAt: number | null }
interface SiteSettings { home?: string, index?: boolean, canonical?: string }
interface WorkspaceDetail { id: string, name: string, icon: string | null, alias: string | null, site: SiteSettings, role: MemberRole }

export function SettingsPage() {
  const ws = useCurrentWorkspace()
  const [detail, setDetail] = useState<WorkspaceDetail | null>(null)
  const [me, setMe] = useState<{ instanceOwner: boolean } | null>(null)
  const reload = () => ws ? api<WorkspaceDetail>(`/api/workspaces/${ws.id}`).then(setDetail) : Promise.resolve()
  useEffect(() => { setDetail(null); void reload() }, [ws?.id])
  useEffect(() => { void api<{ instanceOwner: boolean }>('/api/me').then(setMe) }, [])
  const owner = detail?.role === 'owner'
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24 space-y-14">
      <h1 className="font-serif text-2xl font-semibold tracking-wide">设置</h1>
      {detail && (
        <div className="space-y-10">
          <div className="text-[13px] text-muted -mb-6">工作区 · {MEMBER_ROLE_LABEL[detail.role]}</div>
          <WorkspaceGeneral ws={detail} editable={owner} onSaved={reload} />
          {owner && <PublicSite ws={detail} onSaved={reload} />}
          {owner && <Tokens />}
          {detail.role !== 'guest' && <Members />}
          <section>
            <h2 className="text-[15px] font-medium mb-1">文件</h2>
            <p className="text-[13px] text-muted">这个工作区的图片和附件、孤儿文件清理都在<Link to="/files" className="text-accent hover:underline">文件管理</Link>里。</p>
          </section>
        </div>
      )}
      {me?.instanceOwner && (
        <div className="space-y-10 pt-10 border-t border-line">
          <div className="text-[13px] text-muted -mb-6">实例（所有工作区共用）</div>
          <Instance />
          <Reading />
        </div>
      )}
      <section>
        <Button variant="outline" onClick={async () => { await api('/api/auth/sign-out', { body: {} }); location.href = '/login' }}><LogOut size={14} /> 退出登录</Button>
      </section>
      <PoweredBy />
    </div>
  )
}

/** The workspace's own name and icon, shown in the switcher. */
function WorkspaceGeneral({ ws, editable, onSaved }: { ws: WorkspaceDetail, editable: boolean, onSaved: () => void }) {
  const [name, setName] = useState(ws.name)
  const [icon, setIcon] = useState(ws.icon ?? '')
  const [error, setError] = useState('')
  useEffect(() => { setName(ws.name); setIcon(ws.icon ?? '') }, [ws.name, ws.icon])
  const save = async (patch: { name?: string, icon?: string | null }) => {
    setError('')
    try { await api(`/api/workspaces/${ws.id}`, { method: 'PATCH', body: patch }); await loadWorkspaces(); onSaved() } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1">工作区</h2>
      <p className="text-[13px] text-muted mb-3">页面、文件、Token 和公开站点都按工作区分开。图标可以是一个 emoji 或图片地址。</p>
      <div className="flex items-center gap-2">
        <span className="size-9 shrink-0 rounded-lg border border-line bg-surface flex items-center justify-center">{icon ? <PageIcon icon={icon} size={20} /> : <span className="text-muted text-sm">{[...name][0]}</span>}</span>
        <input value={icon} disabled={!editable} onChange={e => setIcon(e.target.value)} onBlur={() => { if (icon !== (ws.icon ?? '')) void save({ icon: icon.trim() || null }) }}
          placeholder="图标" className="w-24 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent disabled:opacity-60" />
        <input value={name} disabled={!editable} onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() !== ws.name) void save({ name }) }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          className="flex-1 min-w-0 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent disabled:opacity-60" />
      </div>
      {error && <div className="text-xs text-danger mt-2">{error}</div>}
    </section>
  )
}

function Members() {
  const [members, setMembers] = useState<{ userId: string, name: string, email: string, role: MemberRole }[]>([])
  useEffect(() => { void api<typeof members>(wsApi('/members')).then(setMembers) }, [])
  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><Users size={15} /> 成员</h2>
      <p className="text-[13px] text-muted mb-3">所有者管理工作区；成员按页面的「成员权限」访问；访客只能访问单独授权给他们的页面。</p>
      <ul className="divide-y divide-line border-y border-line">
        {members.map(m => (
          <li key={m.userId} className="flex items-center gap-3 py-2 text-sm">
            <span className="truncate">{m.name}</span>
            <span className="text-xs text-muted truncate">{m.email}</span>
            <span className="ml-auto text-[11px] px-1.5 rounded bg-sunken text-muted">{MEMBER_ROLE_LABEL[m.role]}</span>
          </li>
        ))}
      </ul>
    </section>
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
      <h2 className="text-[15px] font-medium mb-1">实例</h2>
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
        <a href="https://github.com/project-epb/myosotis-cms" target="_blank" rel="noopener" className="font-medium hover:underline">Powered by Myosotis</a>
        <span className="text-muted">· © dragon-fish 及 Myosotis 贡献者</span>
      </div>
      <p>A self-hosted, Notion-like knowledge base that doubles as your website and headless CMS.<br />AI-native · Markdown-first · Fully versioned</p>
      <p>
        开源于 <a href="https://github.com/project-epb/myosotis-cms" target="_blank" rel="noopener" className="text-accent hover:underline">GitHub</a>，AGPL-3.0 许可，欢迎 star、反馈与 PR。最初为一部小说的设定集而写。
      </p>
    </footer>
  )
}

/** A token's connected page: it sees only that page's subtree. */
function ConnectedPage({ pageId, onChange }: { pageId: string | null, onChange: (id: string | null) => void }) {
  const tree = useTree()
  const [picking, setPicking] = useState(false)
  return (
    <span className="relative inline-flex items-center gap-1">
      <Button size="sm" variant="outline" onClick={() => setPicking(true)} title="只能访问这个页面及其子页面">
        <Link2 size={13} /> {pageId ? (tree.find(n => n.id === pageId)?.title || '未命名') : '整个工作区'}
      </Button>
      {pageId && <Button size="sm" onClick={() => onChange(null)}>不限</Button>}
      <PagePicker open={picking} onClose={() => setPicking(false)} title="连接到页面" placeholder="搜索页面…" onPick={id => { setPicking(false); onChange(id) }} />
    </span>
  )
}

function Tokens() {
  const tree = useTree()
  const [tokens, setTokens] = useState<Token[]>([])
  const [name, setName] = useState('')
  const [cap, setCap] = useState<TokenCap>('public')
  const [pageId, setPageId] = useState<string | null>(null)
  const [freshCap, setFreshCap] = useState<TokenCap>('public')
  const pageTitle = (id: string | null) => id ? (tree.find(n => n.id === id)?.title || '未命名') : '整个工作区'
  const [fresh, setFresh] = useState<string | null>(null)
  const [freshName, setFreshName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [rotating, setRotating] = useState<string | null>(null)
  const load = () => api<Token[]>(wsApi('/tokens')).then(setTokens)
  useEffect(() => { void load() }, [])

  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><KeyRound size={15} /> API Token</h2>
      <p className="text-[13px] text-muted mb-4">
        网站用「公开读者」读 <code className="font-mono text-xs">/api/cms/*</code>（只有公开页面，不输出内部属性）。
        脚本和 AI 用 <code className="font-mono text-xs">/api/v1</code> 或 MCP（<code className="font-mono text-xs">/mcp</code>），能做什么由级别和你自己的权限共同决定，修改会在历史里标出来源。
        Token 只能访问这个工作区，也可以连接到一个页面，只访问它的子页面。Token 只在创建时显示一次。
      </p>
      <div className="flex flex-wrap gap-2 mb-4">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="用途，比如 my-website" className="h-8 flex-1 min-w-40 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <select value={cap} onChange={e => setCap(e.target.value as TokenCap)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm outline-none" title={TOKEN_CAP_HINT[cap]}>
          {TOKEN_CAPS.map(r => <option key={r} value={r}>{TOKEN_CAP_LABEL[r]}</option>)}
        </select>
        <ConnectedPage pageId={pageId} onChange={setPageId} />
        <Button variant="solid" onClick={async () => { const r = await api<{ token: string }>(wsApi('/tokens'), { body: { name, cap, pageId } }); setFresh(r.token); setFreshCap(cap); setFreshName(name || '未命名'); setName(''); setPageId(null); void load() }}>创建</Button>
      </div>
      <p className="text-xs text-muted -mt-2 mb-4">{TOKEN_CAP_LABEL[cap]}：{TOKEN_CAP_HINT[cap]}</p>
      {fresh && (
        <div className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 mb-4 text-sm">
          <div className="text-xs text-muted mb-1">「{freshName}」的新 Token（关闭页面后无法再次查看）</div>
          <div className="flex items-center gap-2">
            <code className="font-mono text-xs break-all flex-1">{fresh}</code>
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(fresh)}><Copy size={13} /> 复制</Button>
          </div>
          {freshCap !== 'public' && (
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
          ? <TokenEditor key={t.id} token={t} onDone={() => { setEditing(null); void load() }} />
          : (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="flex-1 min-w-24 truncate">{t.name}</span>
              <span className={cx('text-[11px] px-1.5 rounded', t.cap === 'public' ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')} title={TOKEN_CAP_HINT[t.cap]}>{TOKEN_CAP_LABEL[t.cap]}</span>
              <span className="text-[11px] text-muted truncate max-w-28">{pageTitle(t.pageId)}</span>
              <span className="text-xs text-muted tabular-nums">创建于 {formatTime(t.createdAt)}</span>
              <span className="text-xs text-muted tabular-nums w-36 text-right">{t.lastUsedAt ? `最近使用 ${formatTime(t.lastUsedAt)}` : '从未使用'}</span>
              <div className="flex items-center gap-1">
                <Button size="sm" title="编辑" onClick={() => { setEditing(t.id); setRotating(null) }}><Pencil size={13} /></Button>
                {rotating === t.id
                  ? <Button size="sm" variant="danger" onClick={async () => {
                      const r = await api<{ token: string }>(wsApi(`/tokens/${t.id}/rotate`), { body: {} })
                      setFresh(r.token); setFreshCap(t.cap); setFreshName(t.name); setRotating(null)
                    }}>旧密钥将失效，确认</Button>
                  : <Button size="sm" title="轮转密钥" onClick={() => setRotating(t.id)}><RefreshCw size={13} /></Button>}
                <Button size="sm" variant="danger" title="删除" onClick={async () => { await api(wsApi(`/tokens/${t.id}`), { method: 'DELETE' }); void load() }}><Trash2 size={13} /></Button>
              </div>
            </li>
          ))}
        {!tokens.length && <li className="py-2 text-sm text-muted">还没有 Token</li>}
      </ul>
    </section>
  )
}

const MCP_CLIENTS = {
  claude: { label: 'Claude Code', hint: '在终端运行，对所有目录生效：', snippet: (url: string, auth: string) => `claude mcp add --transport http --scope user myo-cms ${url} --header "Authorization: ${auth}"` },
  codex: { label: 'Codex', hint: '加到 ~/.codex/config.toml：', snippet: (url: string, auth: string) => `[mcp_servers.myo-cms]\nurl = "${url}"\nhttp_headers = { Authorization = "${auth}" }` },
  cursor: { label: 'Cursor 等', hint: '加到 ~/.cursor/mcp.json（多数客户端通用这个格式）：', snippet: (url: string, auth: string) => JSON.stringify({ mcpServers: { 'myo-cms': { url, headers: { Authorization: auth } } } }, null, 2) },
  opencode: { label: 'OpenCode', hint: '加到 opencode.json：', snippet: (url: string, auth: string) => JSON.stringify({ mcp: { 'myo-cms': { type: 'remote', url, headers: { Authorization: auth } } } }, null, 2) },
}
type McpClient = keyof typeof MCP_CLIENTS

function McpSnippet({ token }: { token: string }) {
  // `sili.` is the product's former name, kept so the choice survives the rename.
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

function TokenEditor({ token, onDone }: { token: Token, onDone: () => void }) {
  const [name, setName] = useState(token.name)
  const [cap, setCap] = useState<TokenCap>(token.cap)
  const [pageId, setPageId] = useState<string | null>(token.pageId)
  const save = async () => { await api(wsApi(`/tokens/${token.id}`), { method: 'PATCH', body: { name, cap, pageId } }); onDone() }
  return (
    <li className="py-2 space-y-1.5">
      <div className="flex flex-wrap gap-2">
        <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') onDone() }} autoFocus className="h-8 flex-1 min-w-32 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
        <select value={cap} onChange={e => setCap(e.target.value as TokenCap)} className="h-8 rounded-md border border-line bg-surface px-2 text-sm outline-none" title={TOKEN_CAP_HINT[cap]}>
          {TOKEN_CAPS.map(r => <option key={r} value={r}>{TOKEN_CAP_LABEL[r]}</option>)}
        </select>
        <ConnectedPage pageId={pageId} onChange={setPageId} />
        <Button variant="solid" onClick={() => void save()}>保存</Button>
        <Button onClick={onDone}>取消</Button>
      </div>
      <p className="text-xs text-muted">{TOKEN_CAP_LABEL[cap]}：{TOKEN_CAP_HINT[cap]}。保存后立即生效，密钥不变。</p>
    </li>
  )
}

/** The workspace's public site: alias, home page, indexing and canonical URLs. */
function PublicSite({ ws, onSaved }: { ws: WorkspaceDetail, onSaved: () => void }) {
  const tree = useTree()
  const [site, setSite] = useState<SiteSettings>(ws.site)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [picking, setPicking] = useState(false)
  const [aliasInput, setAliasInput] = useState(ws.alias ?? '')
  const [aliasError, setAliasError] = useState('')
  useEffect(() => { setSite(ws.site); setAliasInput(ws.alias ?? '') }, [ws])
  const seg = ws.alias ?? ws.id
  const claim = async () => {
    const v = aliasInput.trim().toLowerCase()
    const problem = aliasProblem(v)
    if (problem) { setAliasError(problem); return }
    try { await api(`/api/workspaces/${ws.id}/alias`, { method: 'PUT', body: { alias: v } }); setAliasError(''); onSaved() } catch (e) { setAliasError(e instanceof Error ? e.message : '申请失败') }
  }
  const release = async () => { await api(`/api/workspaces/${ws.id}/alias`, { method: 'DELETE' }); setAliasInput(''); onSaved() }
  const publicPages = useMemo(() => tree.filter(n => n.isPublic), [tree])
  const publicIds = useMemo(() => new Set(publicPages.map(p => p.id)), [publicPages])
  const save = async (next: SiteSettings) => {
    setSite(next); setSaving(true); setError('')
    try { setSite(await api<SiteSettings>(`/api/workspaces/${ws.id}/site`, { method: 'PUT', body: next })) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') } finally { setSaving(false) }
  }
  // Without a chosen home the site opens the first public top-level page.
  const ids = new Set(tree.map(n => n.id))
  const fallbackHome = tree.find(n => (!n.parentId || !ids.has(n.parentId)) && n.isPublic)
  const homeId = site.home ?? fallbackHome?.id
  const homeOk = !!homeId && publicIds.has(homeId)
  return (
    <section>
      <h2 className="text-[15px] font-medium mb-1 flex items-center gap-2"><Globe size={15} /> 公开站点</h2>
      <p className="text-[13px] text-muted mb-4">
        发布到网络的页面可以在 <code className="font-mono text-xs">/s/&lt;工作区&gt;/&lt;页面 slug&gt;</code> 直接浏览（只读）。这里设置站点首页，
        以及是否允许搜索引擎收录（默认不允许）；如果这些页面在你自己的网站上也有，填上 canonical 地址模板，搜索引擎会把权重算给你的网站。
      </p>
      <div className="rounded-lg border border-line p-3 text-sm space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 mr-auto"><input type="checkbox" checked={!!site.index} onChange={e => void save({ ...site, index: e.target.checked })} className="accent-[var(--accent)]" /> 允许搜索引擎收录</label>
          {saving && <Spinner />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted shrink-0">别名</span>
          <span className="text-xs text-muted font-mono">/s/</span>
          <input value={aliasInput} onChange={e => { setAliasInput(e.target.value.toLowerCase()); setAliasError('') }} onKeyDown={e => { if (e.key === 'Enter') void claim() }}
            placeholder="至少 3 个字符，如 wiki" className="h-8 w-40 rounded-md border border-line bg-surface px-2.5 text-sm font-mono outline-none focus:border-accent" />
          <Button size="sm" variant="outline" disabled={aliasInput === (ws.alias ?? '') || !aliasInput} onClick={() => void claim()}>{ws.alias ? '修改' : '申请'}</Button>
          {ws.alias && <Button size="sm" onClick={() => void release()}>释放</Button>}
          {aliasError && <span className="text-xs text-danger">{aliasError}</span>}
          {!aliasError && <span className="text-[11px] text-muted">全站唯一，先到先得；每个工作区一个</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted shrink-0">首页</span>
          <Button size="sm" variant="outline" onClick={() => setPicking(true)} title="从这个工作区的公开页面中搜索">
            <Search size={13} /> {site.home ? (tree.find(n => n.id === site.home)?.title || '未命名') : `${fallbackHome?.title || '未命名'}（第一个公开的顶层页面）`}
          </Button>
          {site.home && <Button size="sm" onClick={() => void save({ ...site, home: undefined })}>恢复默认</Button>}
          <PagePicker open={picking} onClose={() => setPicking(false)} title="选择首页" placeholder="搜索这个工作区的公开页面…"
            filter={n => publicIds.has(n.id)} onPick={id => { setPicking(false); void save({ ...site, home: id }) }} />
        </div>
        <input defaultValue={site.canonical ?? ''} onBlur={e => { if (e.target.value !== (site.canonical ?? '')) void save({ ...site, canonical: e.target.value.trim() || undefined }) }}
          placeholder="canonical 地址模板，可选，如 https://example.com/wiki/{slug}" className="w-full h-8 rounded-md border border-line bg-surface px-2.5 text-xs font-mono outline-none focus:border-accent" />
        {error && <div className="text-xs text-danger">{error}</div>}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {homeOk
            ? <a href={`/s/${encodeURIComponent(seg)}`} target="_blank" className="text-accent hover:underline">{location.origin}/s/{seg}</a>
            : <span className="text-[#c58a3a]">首页不是公开页面，打开站点首页会是 404；其他公开页面仍可通过各自地址访问</span>}
          <span className="text-muted">{publicPages.length} 个公开页面</span>
        </div>
      </div>
    </section>
  )
}
