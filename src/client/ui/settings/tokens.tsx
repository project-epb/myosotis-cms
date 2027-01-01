import { useEffect, useState } from 'react'
import { Trash2, Pencil, RefreshCw, Link2 } from 'lucide-react'
import { api } from '../../api'
import { Button, Modal, cx, formatTime } from '../primitives'
import { TOKEN_CAPS, TOKEN_CAP_LABEL, tokenCapSummary, type TokenCap, type TokenScopeLabel, type WorkspaceCaps } from '@/shared/model'
import { useCurrentWorkspace, useNode, useWorkspaces, type WorkspaceInfo } from '../../store'
import { PagePicker } from '../PagePicker'
import { CopyButton } from '../ShareLinkCard'

/** Scope: `pageId` (one subtree), else `workspaceIds`, else (both null) every workspace the person belongs to. */
interface Scope { workspaceIds: string[] | null, /** Levels that differ from `cap`, by workspace. */ workspaceCaps: WorkspaceCaps | null, pageId: string | null }
interface Token extends Scope { id: string, name: string, cap: TokenCap, pageTitle: string | null, createdAt: number, lastUsedAt: number | null }
type TokenInput = Scope & { name: string, cap: TokenCap }

const path = (p: string) => `/api/me${p}`
export const CMS_DOCS = 'https://github.com/project-epb/myosotis-cms/blob/master/docs/api.md#cms'
export const spaceNames = (ids: string[], all: WorkspaceInfo[]) => ids.map(id => all.find(w => w.id === id)?.name ?? '已退出的工作区')
type Levels = Pick<Scope, 'workspaceIds' | 'workspaceCaps'> & { cap: TokenCap }
/** The levels in use, highest first, each with its workspaces (null: the whole scope is at one level). */
function levelsOf(s: Levels): { cap: TokenCap, ids: string[] | null }[] {
  if (!s.workspaceIds || !s.workspaceCaps) return [{ cap: s.cap, ids: null }]
  const at = (id: string) => s.workspaceCaps![id] ?? s.cap
  const used = TOKEN_CAPS.map(cap => ({ cap, ids: s.workspaceIds!.filter(id => at(id) === cap) })).filter(l => l.ids.length).reverse()
  return used.length > 1 ? used : [{ cap: used[0]?.cap ?? s.cap, ids: null }]
}
/** What it may do, a sentence for each level in use. */
function summaries(s: Scope & { cap: TokenCap, pageTitle: string | null }, all: WorkspaceInfo[]) {
  return levelsOf(s).map(l => tokenCapSummary(l.cap, l.ids ? { spaces: spaceNames(l.ids, all) } : scopeLabel(s, all)))
}
/** Nothing when workspaces differ: `scopeText` beside it then names the level of each. */
export function CapBadge({ of, title }: { of: Levels, title?: string }) {
  const [{ cap }, ...others] = levelsOf(of)
  if (others.length) return null
  return <span className={cx('shrink-0 text-[11px] px-1.5 rounded', cap === 'public' ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')} title={title}>{TOKEN_CAP_LABEL[cap]}</span>
}
function scopeLabel(s: Scope & { pageTitle: string | null }, all: WorkspaceInfo[]): TokenScopeLabel {
  if (s.pageId) return { page: s.pageTitle || '未命名' }
  return { spaces: s.workspaceIds ? spaceNames(s.workspaceIds, all) : null }
}
export function scopeText(s: Scope & { cap: TokenCap, pageTitle: string | null }, all: WorkspaceInfo[]) {
  const levels = levelsOf(s)
  if (levels.length > 1) return levels.map(l => `${spaceNames(l.ids!, all).join('、')}（${TOKEN_CAP_LABEL[l.cap]}）`).join('、')
  const l = scopeLabel(s, all)
  return 'page' in l ? `「${l.page}」及其子页面` : l.spaces ? l.spaces.join('、') : '所有工作区'
}

/**
 * Level, scope and a plain sentence of what the token may do; shared by the create form, the editor, and OAuth apps
 * (consent page, connected apps), which have no name of their own to give.
 */
export function TokenForm({ init, submitLabel, onSubmit, onCancel, app }: {
  init: TokenInput & { pageTitle: string | null }
  submitLabel: string
  onSubmit: (v: TokenInput) => Promise<void>
  onCancel?: () => void
  /** For an OAuth app: no name field, and the summary speaks of the app. */
  app?: boolean
}) {
  const all = useWorkspaces()
  const current = useCurrentWorkspace()
  const [name, setName] = useState(init.name)
  const [cap, setCap] = useState<TokenCap>(init.cap)
  const [mode, setMode] = useState<'all' | 'spaces' | 'page'>(init.pageId ? 'page' : init.workspaceIds ? 'spaces' : 'all')
  const [spaces, setSpaces] = useState<string[]>(init.workspaceIds ?? (current ? [current.id] : []))
  // Levels chosen for single workspaces; any other ticked one is at `cap`.
  const [caps, setCaps] = useState<WorkspaceCaps>(init.workspaceCaps ?? {})
  const [pageId, setPageId] = useState<string | null>(init.pageId)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  // Picked pages come from the open workspace and load into the tree; a saved one elsewhere keeps its saved title.
  const page = useNode(pageId)
  const pageTitle = page?.title ?? (pageId === init.pageId ? init.pageTitle : null) ?? '未命名'
  const capAt = (id: string) => caps[id] ?? cap
  // Stored beside the differing levels, and what a reader that knows nothing of them goes by: the lowest.
  const level = mode === 'spaces' && spaces.length ? TOKEN_CAPS.find(c => spaces.some(id => capAt(id) === c))! : cap
  const mixed = mode === 'spaces' && spaces.some(id => capAt(id) !== level)
  const scope: Scope = {
    pageId: mode === 'page' ? pageId : null,
    workspaceIds: mode === 'spaces' ? spaces : null,
    workspaceCaps: mixed ? Object.fromEntries(spaces.map(id => [id, capAt(id)])) : null,
  }
  const unreadable = cap === 'public' && mode === 'page' && page && !page.isPublic
  const submit = async () => {
    if (mode === 'page' && !pageId) { setError('请选择要连接的页面'); return }
    if (mode === 'spaces' && !spaces.length) { setError('请至少选择一个工作区'); return }
    setError('')
    try { await onSubmit({ name, cap: level, ...scope }) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  const choice = (active: boolean) => cx('flex-1 min-w-32 text-left rounded-md border px-3 py-2 text-sm', active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong')
  const toggle = (id: string) => setSpaces(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  return (
    <div className="space-y-3">
      {!app && <input value={name} onChange={e => setName(e.target.value)} placeholder="用途，比如 my-website、claude" autoFocus={!!onCancel}
        className="h-8 w-full rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />}
      <div>
        <div className="text-xs text-muted mb-1.5">能做什么{mixed && '（各工作区不同，见下方）'}</div>
        <div className="flex flex-wrap gap-2">
          {TOKEN_CAPS.map(c => (
            <button key={c} type="button" onClick={() => { setCap(c); setCaps({}) }} className={choice(!mixed && level === c)}>{TOKEN_CAP_LABEL[c]}</button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-xs text-muted mb-1.5">能访问哪里</div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setMode('all')} className={choice(mode === 'all')}>所有工作区</button>
          {/* The workspace list may arrive after mount (the consent page), so the open one is picked here, not in the initial state. */}
          <button type="button" onClick={() => { setMode('spaces'); if (!spaces.length && current) setSpaces([current.id]) }} className={choice(mode === 'spaces')}>指定工作区</button>
          <button type="button" onClick={() => { setMode('page'); if (!pageId) setPicking(true) }} className={choice(mode === 'page')}>
            <span className="inline-flex items-center gap-1.5"><Link2 size={13} /> {mode === 'page' && pageId ? `「${pageTitle}」及其子页面` : '某个页面及其子页面'}</span>
          </button>
        </div>
        {mode === 'spaces' && (
          <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-surface text-sm">
            {all.map(w => (
              <li key={w.id} className="flex items-center gap-3 h-10 px-3">
                <label className="flex flex-1 min-w-0 h-full items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={spaces.includes(w.id)} onChange={() => toggle(w.id)} className="shrink-0 accent-[var(--myo-accent)]" />
                  <span className="truncate">{w.name}</span>
                </label>
                {spaces.includes(w.id) && (
                  <select aria-label={`在「${w.name}」能做什么`} value={capAt(w.id)} onChange={e => setCaps(s => ({ ...s, [w.id]: e.target.value as TokenCap }))}
                    className="h-7 w-24 shrink-0 rounded-md border border-line bg-surface px-1.5 text-[13px] outline-none focus:border-accent">
                    {TOKEN_CAPS.map(c => <option key={c} value={c}>{TOKEN_CAP_LABEL[c]}</option>)}
                  </select>
                )}
              </li>
            ))}
          </ul>
        )}
        {mode === 'page' && (
          <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-muted">
            <Button size="sm" onClick={() => setPicking(true)}>{pageId ? '换一个页面' : '选择页面'}</Button>
            {/* The picker searches the open workspace only. */}
            <span>在当前工作区「{current?.name}」里搜索；要连接其他工作区的页面，先切换到那个工作区。</span>
          </div>
        )}
        <PagePicker open={picking} onClose={() => setPicking(false)} title="连接到页面" placeholder="搜索页面…" onPick={id => { setPicking(false); setPageId(id) }} />
      </div>
      {summaries({ ...scope, cap: level, pageTitle }, all).map(s => <p key={s} className="text-[13px] text-ink-soft">{app ? '这个应用' : '这个 Token '}{s}。</p>)}
      {unreadable && <p className="text-xs text-[#c58a3a]">「{pageTitle}」没有发布到网络，公开读者什么也读不到。要读未发布的内容，请选「只读」。</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button variant="solid" onClick={() => void submit()}>{submitLabel}</Button>
        {onCancel && <Button onClick={onCancel}>取消</Button>}
      </div>
    </div>
  )
}

/**
 * How to use a token right after it is made: the CMS when its scope is one workspace or one page (CMS paths
 * name either), the API and MCP for every level but `public`.
 */
function TokenUsage({ token, cap, scope }: { token: string, cap: TokenCap, scope: Scope }) {
  const all = useWorkspaces()
  const one = scope.workspaceIds?.length === 1 ? all.find(w => w.id === scope.workspaceIds![0]) : undefined
  const cms = scope.pageId ? `${location.origin}/api/cms/pages/${scope.pageId}` : one ? `${location.origin}/api/cms/spaces/${one.alias ?? one.id}/pages` : null
  return (
    <div className="space-y-3">
      {cms && <div>
        <div className="text-xs text-muted mb-1">网站读取内容（<a href={CMS_DOCS} target="_blank" rel="noopener" className="text-accent hover:underline">CMS 接口说明</a>）：</div>
        <code className="block font-mono text-xs break-all">{`curl ${cms} -H "Authorization: Bearer ${token}"`}</code>
      </div>}
      {levelsOf({ cap, ...scope })[0].cap !== 'public' && (
        <>
          <div>
            <div className="text-xs text-muted mb-1">脚本调用（<a href="/api/v1" target="_blank" className="text-accent hover:underline">全部操作</a>）：</div>
            {/* A token reaching several workspaces needs "workspace" for search; list_workspaces works for any. */}
            <code className="block font-mono text-xs break-all">{cms
              ? `curl -X POST ${location.origin}/api/v1/search -H "Authorization: Bearer ${token}" -d '{"query":"…"}'`
              : `curl -X POST ${location.origin}/api/v1/list_workspaces -H "Authorization: Bearer ${token}" -d '{}'`}</code>
          </div>
          <McpSnippet token={token} />
        </>
      )}
    </div>
  )
}

/** A key just made or rotated: the only time it is shown. */
function NewKey({ token, cap, scope, onClose }: { token: string, cap: TokenCap, scope: Scope, onClose: () => void }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-[13px] text-ink-soft">请先复制保存，关闭后无法再次查看。</p>
      <div className="flex items-center gap-2 rounded-md bg-sunken px-3 py-2">
        <code className="font-mono text-xs break-all flex-1">{token}</code>
        <CopyButton autoFocus text={token} />
      </div>
      <TokenUsage token={token} cap={cap} scope={scope} />
      <div className="flex justify-end"><Button variant="outline" onClick={onClose}>关闭</Button></div>
    </div>
  )
}

/** The signed-in person's tokens, on the account page. */
export function Tokens() {
  const all = useWorkspaces()
  const [tokens, setTokens] = useState<Token[]>([])
  const [fresh, setFresh] = useState<{ token: string, name: string, cap: TokenCap, scope: Scope } | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [rotating, setRotating] = useState<Token | null>(null)
  const [deleting, setDeleting] = useState<Token | null>(null)
  const load = () => api<Token[]>(path('/tokens')).then(setTokens)
  useEffect(() => { void load() }, [])
  const scopeOf = (t: Scope): Scope => ({ workspaceIds: t.workspaceIds, workspaceCaps: t.workspaceCaps, pageId: t.pageId })

  return (
    <section>
      <p className="text-[13px] text-muted mb-4">
        给网站、脚本和 AI 用，修改会在历史里标出来源。Token 代表你本人，权限不会超过你；可以覆盖你加入的所有工作区、其中几个，或者只连接一个页面，等于把这个页面及其子页面分享给它。密钥只在创建或轮转时显示一次。
      </p>
      <Button variant="solid" className="mb-4" onClick={() => setCreating(true)}>创建 Token</Button>
      <ul className="@container divide-y divide-line border-y border-line">
        {tokens.map(t => editing === t.id
          ? <TokenEditor key={t.id} token={t} onDone={() => { setEditing(null); void load() }} />
          : (
            <li key={t.id} className="flex flex-wrap @2xl:flex-nowrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="flex-1 min-w-24 truncate" title={t.name}>{t.name}</span>
              <CapBadge of={t} title={summaries(t, all).join('\n')} />
              <span className="min-w-0 text-[11px] text-muted truncate max-w-40" title={scopeText(t, all)}>{scopeText(t, all)}</span>
              <span className="shrink-0 text-xs text-muted tabular-nums">创建于 {formatTime(t.createdAt)}</span>
              <span className="shrink-0 text-xs text-muted tabular-nums w-36 text-right">{t.lastUsedAt ? `最近使用 ${formatTime(t.lastUsedAt)}` : '从未使用'}</span>
              <div className="flex shrink-0 items-center gap-1">
                <Button size="sm" title="编辑" onClick={() => setEditing(t.id)}><Pencil size={13} /></Button>
                <Button size="sm" title="轮转密钥" onClick={() => setRotating(t)}><RefreshCw size={13} /></Button>
                <Button size="sm" variant="danger" title="删除" onClick={() => setDeleting(t)}><Trash2 size={13} /></Button>
              </div>
            </li>
          ))}
        {!tokens.length && <li className="py-2 text-sm text-muted">还没有 Token</li>}
      </ul>
      {/* One modal for both steps. A request still running when the form is closed opens it again with the key. */}
      <Modal open={creating || !!fresh} pinned={!!fresh} wide top title={fresh ? `${fresh.name} 的密钥` : '创建 Token'} onClose={() => { setCreating(false); setFresh(null) }}>
        <div className="px-5 pt-1 pb-5">
          {fresh
            ? <NewKey {...fresh} onClose={() => setFresh(null)} />
            : <TokenForm init={{ name: '', cap: 'view', workspaceIds: null, workspaceCaps: null, pageId: null, pageTitle: null }} submitLabel="创建 Token" onCancel={() => setCreating(false)} onSubmit={async v => {
                const r = await api<{ token: string }>(path('/tokens'), { body: v })
                setFresh({ token: r.token, name: v.name || '未命名', cap: v.cap, scope: scopeOf(v) })
                setCreating(false)
                void load()
              }} />}
        </div>
      </Modal>
      <RotateToken token={rotating} onClose={() => setRotating(null)}
        onRotated={(t, key) => { setRotating(null); setFresh({ token: key, name: t.name || '未命名', cap: t.cap, scope: scopeOf(t) }) }} />
      <DeleteToken token={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); void load() }} />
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
        <CopyButton variant="ghost" text={text} />
      </div>
    </>
  )
}

function TokenEditor({ token, onDone }: { token: Token, onDone: () => void }) {
  return (
    <li className="py-3">
      <TokenForm init={token} submitLabel="保存（密钥不变）" onCancel={onDone}
        onSubmit={async v => { await api(path(`/tokens/${token.id}`), { method: 'PATCH', body: v }); onDone() }} />
    </li>
  )
}

/**
 * Deleting cuts off whatever uses the token (a production website, an agent) at once and cannot be undone,
 * so it asks for the token's name typed out, not a click that a slip of the pointer can give.
 */
function DeleteToken({ token, onClose, onDeleted }: { token: Token | null, onClose: () => void, onDeleted: () => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const name = token ? token.name || '未命名' : ''
  useEffect(() => { setTyped(''); setError('') }, [token?.id])
  const confirm = async () => {
    if (!token || typed.trim() !== name) return
    setBusy(true)
    setError('')
    try { await api(path(`/tokens/${token.id}`), { method: 'DELETE' }); onDeleted() } catch (e) { setError(e instanceof Error ? e.message : '删除失败') } finally { setBusy(false) }
  }
  return (
    <Modal open={!!token} onClose={onClose} title="删除 Token">
      <form className="px-5 pb-4 space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void confirm() }}>
        <p className="text-ink-soft">删除后，正在使用「{name}」的网站、脚本和 AI 会立即失去访问权限。此操作无法撤销。</p>
        <label className="block">
          <span className="text-xs text-muted">输入 Token 名称 <code className="font-mono text-ink select-all">{name}</code> 以确认</span>
          <input autoFocus value={typed} onChange={e => setTyped(e.target.value)} spellCheck={false} autoComplete="off"
            className="mt-1 w-full h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-danger" />
        </label>
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>取消</Button>
          <Button type="submit" variant="danger" disabled={busy || typed.trim() !== name}>{busy ? '删除中…' : '删除'}</Button>
        </div>
      </form>
    </Modal>
  )
}

/** Rotating also cuts off everything still holding the old key, so it is a deliberate confirm, never an armed button. */
function RotateToken({ token, onClose, onRotated }: { token: Token | null, onClose: () => void, onRotated: (t: Token, key: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setError('') }, [token?.id])
  const rotate = async () => {
    if (!token) return
    setBusy(true)
    setError('')
    try { onRotated(token, (await api<{ token: string }>(path(`/tokens/${token.id}/rotate`), { body: {} })).token) } catch (e) { setError(e instanceof Error ? e.message : '轮转失败') } finally { setBusy(false) }
  }
  return (
    <Modal open={!!token} onClose={onClose} title="轮转密钥">
      <div className="px-5 pb-4 space-y-3 text-sm">
        <p className="text-ink-soft">将为「{token ? token.name || '未命名' : ''}」生成新密钥，旧密钥立即失效。正在使用它的网站、脚本和 AI 需要换成新密钥才能继续访问。</p>
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          {/* Focus on cancel: Enter right after opening must not rotate. */}
          <Button autoFocus onClick={onClose}>取消</Button>
          <Button disabled={busy} onClick={() => void rotate()} className="bg-[#c58a3a] text-white hover:opacity-90">{busy ? '轮转中…' : '轮转密钥'}</Button>
        </div>
      </div>
    </Modal>
  )
}
