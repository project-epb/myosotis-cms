import { useEffect, useState } from 'react'
import { Copy, Trash2, Pencil, RefreshCw, Link2 } from 'lucide-react'
import { api } from '../../api'
import { Button, Modal, cx, formatTime } from '../primitives'
import { TOKEN_CAPS, TOKEN_CAP_LABEL, USER_TOKEN_CAPS, tokenCapSummary, userTokenCapSummary, type TokenCap } from '@/shared/model'
import { titleOf, useNode, useNodes, wsApi } from '../../store'
import { PagePicker } from '../PagePicker'

interface Token { id: string, name: string, cap: TokenCap, pageId: string | null, createdAt: number, lastUsedAt: number | null }

/**
 * Where a token list lives: a workspace's tokens (one workspace, may connect a page) or the signed-in person's
 * user tokens (every workspace they belong to; no `public` level, no page).
 */
interface Kind { user: boolean, path: (p: string) => string }
const workspaceKind: Kind = { user: false, path: p => wsApi(p) }
const userKind: Kind = { user: true, path: p => `/api/me${p}` }

/** Level, scope and a plain sentence of what the token may do; shared by the create form and the editor. */
function TokenForm({ kind, init, submitLabel, onSubmit, onCancel }: {
  kind: Kind
  init: { name: string, cap: TokenCap, pageId: string | null }
  submitLabel: string
  onSubmit: (v: { name: string, cap: TokenCap, pageId: string | null }) => Promise<void>
  onCancel?: () => void
}) {
  const [name, setName] = useState(init.name)
  const [cap, setCap] = useState<TokenCap>(init.cap)
  const [scoped, setScoped] = useState(!!init.pageId)
  const [pageId, setPageId] = useState<string | null>(init.pageId)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const page = useNode(pageId)
  const pageTitle = scoped && pageId ? (page?.title || '未命名') : null
  const unreadable = cap === 'public' && scoped && page && !page.isPublic
  const submit = async () => {
    if (scoped && !pageId) { setError('请选择要连接的页面'); return }
    setError('')
    try { await onSubmit({ name, cap, pageId: scoped ? pageId : null }) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  const choice = (active: boolean) => cx('flex-1 min-w-32 text-left rounded-md border px-3 py-2 text-sm', active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong')
  return (
    <div className="space-y-3">
      <input value={name} onChange={e => setName(e.target.value)} placeholder="用途，比如 my-website、claude" autoFocus={!!onCancel}
        className="h-8 w-full rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
      <div>
        <div className="text-xs text-muted mb-1.5">能做什么</div>
        <div className="flex flex-wrap gap-2">
          {(kind.user ? USER_TOKEN_CAPS : TOKEN_CAPS).map(c => (
            <button key={c} type="button" onClick={() => setCap(c)} className={choice(cap === c)}>{TOKEN_CAP_LABEL[c]}</button>
          ))}
        </div>
      </div>
      {!kind.user && <div>
        <div className="text-xs text-muted mb-1.5">能访问哪里</div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setScoped(false)} className={choice(!scoped)}>整个工作区</button>
          <button type="button" onClick={() => { setScoped(true); if (!pageId) setPicking(true) }} className={choice(scoped)}>
            <span className="inline-flex items-center gap-1.5"><Link2 size={13} /> {scoped && pageId ? `「${page?.title || '未命名'}」及其子页面` : '某个页面及其子页面'}</span>
          </button>
          {scoped && <Button size="sm" onClick={() => setPicking(true)}>换一个页面</Button>}
          <PagePicker open={picking} onClose={() => setPicking(false)} title="连接到页面" placeholder="搜索页面…" onPick={id => { setPicking(false); setPageId(id) }} />
        </div>
      </div>}
      <p className="text-[13px] text-ink-soft">这个 Token {kind.user ? userTokenCapSummary(cap) : tokenCapSummary(cap, pageTitle)}。</p>
      {unreadable && <p className="text-xs text-[#c58a3a]">「{page?.title || '未命名'}」没有发布到网络，公开读者什么也读不到。要读未发布的内容，请选「只读」。</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button variant="solid" onClick={() => void submit()}>{submitLabel}</Button>
        {onCancel && <Button onClick={onCancel}>取消</Button>}
      </div>
    </div>
  )
}

/** How to use a token right after it is made: the CMS for every level, the API and MCP for the others. */
function TokenUsage({ token, cap, pageId, seg }: { token: string, cap: TokenCap, pageId: string | null, seg: string | null }) {
  const cms = pageId ? `${location.origin}/api/cms/pages/${pageId}` : `${location.origin}/api/cms/spaces/${seg}/pages`
  return (
    <div className="mt-2 space-y-2">
      {seg !== null && <div>
        <div className="text-xs text-muted mb-1">网站读取内容（<a href="https://github.com/project-epb/myosotis-cms/blob/master/docs/api.md#cms" target="_blank" rel="noopener" className="text-accent hover:underline">CMS 接口说明</a>）：</div>
        <code className="block font-mono text-xs break-all">{`curl ${cms} -H "Authorization: Bearer ${token}"`}</code>
      </div>}
      {cap !== 'public' && (
        <>
          <div>
            <div className="text-xs text-muted mb-1">脚本调用（<a href="/api/v1" target="_blank" className="text-accent hover:underline">全部操作</a>）：</div>
            {/* A user token reaching several workspaces needs "workspace" for search; list_workspaces works for any token. */}
            <code className="block font-mono text-xs break-all">{seg === null
              ? `curl -X POST ${location.origin}/api/v1/list_workspaces -H "Authorization: Bearer ${token}" -d '{}'`
              : `curl -X POST ${location.origin}/api/v1/search -H "Authorization: Bearer ${token}" -d '{"query":"…"}'`}</code>
          </div>
          <McpSnippet token={token} />
        </>
      )}
    </div>
  )
}

export function Tokens({ seg }: { seg: string }) {
  return (
    <TokenList kind={workspaceKind} seg={seg} intro={<>
      给网站、脚本和 AI 用。网站读 <code className="font-mono text-xs">/api/cms/*</code>，脚本和 AI 用 <code className="font-mono text-xs">/api/v1</code> 或 MCP（<code className="font-mono text-xs">/mcp</code>），修改会在历史里标出来源。
      Token 只在这个工作区里有效，权限不会超过你本人；连接到一个页面，就等于把这个页面及其子页面分享给它。密钥只在创建时显示一次。
    </>} />
  )
}

/** The signed-in person's user tokens, shown on the account page. */
export function UserTokens() {
  return (
    <TokenList kind={userKind} seg={null} intro={<>
      给脚本和 AI 用（<code className="font-mono text-xs">/api/v1</code> 或 MCP），一个 Token 覆盖你加入的所有工作区，有多个工作区时也只需配置一次。
      权限不会超过你本人，修改会在历史里标出来源。只给一个网站或一个页面用的 Token，请在工作区设置里创建。密钥只在创建时显示一次。
    </>} />
  )
}

function TokenList({ kind, seg, intro }: { kind: Kind, seg: string | null, intro: React.ReactNode }) {
  const [tokens, setTokens] = useState<Token[]>([])
  const [fresh, setFresh] = useState<{ token: string, name: string, cap: TokenCap, pageId: string | null } | null>(null)
  const [formKey, setFormKey] = useState(0)
  const [editing, setEditing] = useState<string | null>(null)
  const [rotating, setRotating] = useState<Token | null>(null)
  const [deleting, setDeleting] = useState<Token | null>(null)
  useNodes(tokens.flatMap(t => t.pageId ? [t.pageId] : []))
  const pageTitle = (id: string | null) => kind.user ? '所有工作区' : id ? `「${titleOf(id) || '未命名'}」` : '整个工作区'
  const load = () => api<Token[]>(kind.path('/tokens')).then(setTokens)
  useEffect(() => { void load() }, [])

  return (
    <section>
      <p className="text-[13px] text-muted mb-4">{intro}</p>
      <div className="rounded-lg border border-line p-3 mb-4">
        <TokenForm kind={kind} key={formKey} init={{ name: '', cap: 'view', pageId: null }} submitLabel="创建 Token" onSubmit={async v => {
          const r = await api<{ token: string }>(kind.path('/tokens'), { body: kind.user ? { name: v.name, cap: v.cap } : v })
          setFresh({ token: r.token, name: v.name || '未命名', cap: v.cap, pageId: v.pageId })
          setFormKey(k => k + 1)
          void load()
        }} />
      </div>
      {fresh && (
        <div className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 mb-4 text-sm">
          <div className="text-xs text-muted mb-1">「{fresh.name}」的密钥（关闭页面后无法再次查看）</div>
          <div className="flex items-center gap-2">
            <code className="font-mono text-xs break-all flex-1">{fresh.token}</code>
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(fresh.token)}><Copy size={13} /> 复制</Button>
          </div>
          <TokenUsage token={fresh.token} cap={fresh.cap} pageId={fresh.pageId} seg={seg} />
        </div>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {tokens.map(t => editing === t.id
          ? <TokenEditor key={t.id} kind={kind} token={t} onDone={() => { setEditing(null); void load() }} />
          : (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="flex-1 min-w-24 truncate">{t.name}</span>
              <span className={cx('text-[11px] px-1.5 rounded', t.cap === 'public' ? 'bg-sunken text-muted' : 'bg-accent-soft text-accent')} title={kind.user ? userTokenCapSummary(t.cap) : tokenCapSummary(t.cap, t.pageId ? titleOf(t.pageId) || '未命名' : null)}>{TOKEN_CAP_LABEL[t.cap]}</span>
              <span className="text-[11px] text-muted truncate max-w-32">{pageTitle(t.pageId)}</span>
              <span className="text-xs text-muted tabular-nums">创建于 {formatTime(t.createdAt)}</span>
              <span className="text-xs text-muted tabular-nums w-36 text-right">{t.lastUsedAt ? `最近使用 ${formatTime(t.lastUsedAt)}` : '从未使用'}</span>
              <div className="flex items-center gap-1">
                <Button size="sm" title="编辑" onClick={() => setEditing(t.id)}><Pencil size={13} /></Button>
                <Button size="sm" title="轮转密钥" onClick={() => setRotating(t)}><RefreshCw size={13} /></Button>
                <Button size="sm" variant="danger" title="删除" onClick={() => setDeleting(t)}><Trash2 size={13} /></Button>
              </div>
            </li>
          ))}
        {!tokens.length && <li className="py-2 text-sm text-muted">还没有 Token</li>}
      </ul>
      <RotateToken kind={kind} token={rotating} onClose={() => setRotating(null)}
        onRotated={(t, key) => { setRotating(null); setFresh({ token: key, name: t.name || '未命名', cap: t.cap, pageId: t.pageId }) }} />
      <DeleteToken kind={kind} token={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); void load() }} />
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

function TokenEditor({ kind, token, onDone }: { kind: Kind, token: Token, onDone: () => void }) {
  return (
    <li className="py-3">
      <TokenForm kind={kind} init={{ name: token.name, cap: token.cap, pageId: token.pageId }} submitLabel="保存（密钥不变）" onCancel={onDone}
        onSubmit={async v => { await api(kind.path(`/tokens/${token.id}`), { method: 'PATCH', body: kind.user ? { name: v.name, cap: v.cap } : v }); onDone() }} />
    </li>
  )
}

/**
 * Deleting cuts off whatever uses the token (a production website, an agent) at once and cannot be undone,
 * so it asks for the token's name typed out, not a click that a slip of the pointer can give.
 */
function DeleteToken({ kind, token, onClose, onDeleted }: { kind: Kind, token: Token | null, onClose: () => void, onDeleted: () => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const name = token ? token.name || '未命名' : ''
  useEffect(() => { setTyped(''); setError('') }, [token?.id])
  const confirm = async () => {
    if (!token || typed.trim() !== name) return
    setBusy(true)
    setError('')
    try { await api(kind.path(`/tokens/${token.id}`), { method: 'DELETE' }); onDeleted() } catch (e) { setError(e instanceof Error ? e.message : '删除失败') } finally { setBusy(false) }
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
function RotateToken({ kind, token, onClose, onRotated }: { kind: Kind, token: Token | null, onClose: () => void, onRotated: (t: Token, key: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setError('') }, [token?.id])
  const rotate = async () => {
    if (!token) return
    setBusy(true)
    setError('')
    try { onRotated(token, (await api<{ token: string }>(kind.path(`/tokens/${token.id}/rotate`), { body: {} })).token) } catch (e) { setError(e instanceof Error ? e.message : '轮转失败') } finally { setBusy(false) }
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
