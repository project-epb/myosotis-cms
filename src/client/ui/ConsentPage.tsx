import { useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { Button } from './primitives'
import { TokenForm } from './settings/tokens'

interface PublicClient { client_id: string, client_name?: string, client_uri?: string }

/** What each OAuth scope gives the app, in the person's words. */
export const SCOPE_TEXT: Record<string, string> = {
  openid: '知道你是谁（账号 id）',
  profile: '你的名称和头像',
  email: '你的邮箱',
  offline_access: '保持连接，不用每小时重新授权',
  content: '访问你的内容（下面选择范围）',
}

/**
 * The OAuth consent page (spec: 2026-12-20-oauth-and-passkey). Its query is the signed authorization request; the
 * answer goes back with it. Asking for `content` brings the same level and scope choice as making a token.
 */
export function ConsentPage() {
  const query = new URLSearchParams(location.search)
  const clientId = query.get('client_id') ?? ''
  const scopes = (query.get('scope') ?? '').split(' ').filter(Boolean)
  const wantsContent = scopes.includes('content')
  // Where the app gets the browser back; the one fact about the app that the app cannot make up.
  const redirectHost = (() => { try { return new URL(query.get('redirect_uri') ?? '').host } catch { return '' } })()
  const [client, setClient] = useState<PublicClient | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<PublicClient>(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`).then(setClient)
      .catch(() => setError('找不到这个应用，它可能已被删除'))
  }, [clientId])

  const answer = async (accept: boolean, grant?: unknown) => {
    setBusy(true)
    setError('')
    try {
      const r = await api<{ redirect: boolean, url: string }>('/api/oauth/consent', { body: { accept, oauth_query: location.search.slice(1), grant } })
      location.href = r.url
    } catch (e) {
      setError(e instanceof ApiError ? (e.body?.error ?? e.body?.message ?? e.message) : '授权失败')
      setBusy(false)
    }
  }

  const name = client?.client_name || clientId
  return (
    <div className="max-w-xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      <div className="text-[13px] text-muted mb-1">授权</div>
      <h1 className="font-serif text-2xl font-semibold tracking-wide mb-2">「{name}」想要访问你的账号</h1>
      {redirectHost && <p className="text-sm text-muted mb-6">授权后会回到 <code className="font-mono text-xs text-ink">{redirectHost}</code>。不认识这个地址就不要允许。</p>}
      <div className="text-sm mb-1">它会得到：</div>
      <ul className="list-disc pl-5 text-sm text-ink-soft space-y-0.5 mb-6">
        {scopes.map(s => <li key={s}>{SCOPE_TEXT[s] ?? s}</li>)}
      </ul>
      {error && <p className="text-sm text-danger mb-4">{error}</p>}
      {wantsContent
        ? (
          <div className="rounded-lg border border-line p-3">
            <TokenForm app init={{ name: '', cap: 'view', workspaceIds: null, workspaceCaps: null, pageId: null, pageTitle: null }} submitLabel={busy ? '请稍候…' : '允许'}
              onSubmit={v => answer(true, { cap: v.cap, workspaceIds: v.workspaceIds, workspaceCaps: v.workspaceCaps, pageId: v.pageId })} />
            <Button className="mt-2" disabled={busy} onClick={() => void answer(false)}>拒绝</Button>
          </div>
        )
        : (
          <div className="flex gap-2">
            <Button variant="solid" disabled={busy || !client} onClick={() => void answer(true)}>{busy ? '请稍候…' : '允许'}</Button>
            <Button disabled={busy} onClick={() => void answer(false)}>拒绝</Button>
          </div>
        )}
    </div>
  )
}
