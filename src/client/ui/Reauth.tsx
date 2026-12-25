import { useEffect, useState, useSyncExternalStore } from 'react'
import { Fingerprint } from 'lucide-react'
import { authClient, devSignIn } from '../auth'
import { ApiError } from '../api'
import { Button, Modal } from './primitives'
import { useMe } from '../me'

// Re-authentication before sensitive actions, as MediaWiki does. better-auth refuses some actions (adding a passkey,
// unlinking an account) unless the session was signed in within the last day, while sessions last 30 days; signing
// in again here makes a fresh session, and the action is retried. With a passkey on the account only the passkey
// counts (spec: 2026-12-20-oauth-and-passkey): a password that leaked must not be enough.

type AuthResult = { error?: unknown } | null | undefined
const codeOf = (r: AuthResult) => (r?.error as { code?: string } | null | undefined)?.code

let pending: ((ok: boolean) => void) | null = null
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const emit = () => listeners.forEach(l => l())

/** Asks the person to sign in again; resolves true once they have. */
async function reauthenticate(): Promise<boolean> {
  if (await devSignIn()) return true
  pending?.(false)
  return new Promise(resolve => { pending = resolve; emit() })
}
function settle(ok: boolean) {
  const resolve = pending
  pending = null
  emit()
  resolve?.(ok)
}

/** Runs a better-auth call; when it is refused for a stale session, asks to sign in again and runs it once more. */
export async function withFreshSession<T extends AuthResult>(run: () => Promise<T>): Promise<T> {
  const first = await run()
  if (codeOf(first) !== 'SESSION_NOT_FRESH') return first
  return await reauthenticate() ? run() : first
}
export const isStaleSession = (r: AuthResult) => codeOf(r) === 'SESSION_NOT_FRESH'

/** Same for our own API: a call the server refuses with SESSION_NOT_FRESH runs again after signing in again. */
export async function withFreshApi<T>(run: () => Promise<T>): Promise<T> {
  try { return await run() } catch (e) {
    if (!(e instanceof ApiError) || (e.body as { code?: string } | null)?.code !== 'SESSION_NOT_FRESH') throw e
    if (!await reauthenticate()) throw e
    return run()
  }
}

/** Mounted once at the root. */
export function ReauthModal() {
  const open = useSyncExternalStore(subscribe, () => pending !== null)
  return (
    <Modal open={open} onClose={() => settle(false)} title="确认是你本人">
      {open && <ReauthForm />}
    </Modal>
  )
}

function ReauthForm() {
  const me = useMe()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** Null while loading. */
  const [hasPasskey, setHasPasskey] = useState<boolean | null>(null)
  useEffect(() => { void authClient.passkey.listUserPasskeys().then(r => setHasPasskey(!!r.data?.length)) }, [])
  const done = (r: AuthResult, fallback: string) => {
    if (!r?.error) { settle(true); return }
    const code = codeOf(r)
    if (code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED') return
    setError((r.error as { status?: number }).status === 401 ? '密码不对' : (r.error as { message?: string }).message || fallback)
  }
  const byPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!me) return
    setBusy(true); setError('')
    try { done(await authClient.signIn.email({ email: me.email, password }), '验证失败') } finally { setBusy(false) }
  }
  const byPasskey = async () => {
    setError('')
    done(await authClient.signIn.passkey(), 'Passkey 验证失败')
  }
  if (hasPasskey === null) return <div className="h-24" />
  if (hasPasskey) {
    return (
      <div className="px-5 pb-4 space-y-3 text-sm">
        <p className="text-ink-soft">接下来是敏感操作，请用 Passkey 验证身份（指纹、面容或设备密码）。</p>
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={() => settle(false)}>取消</Button>
          <Button variant="solid" autoFocus onClick={() => void byPasskey()}><Fingerprint size={14} /> 用 Passkey 验证</Button>
        </div>
      </div>
    )
  }
  return (
    <form onSubmit={byPassword} className="px-5 pb-4 space-y-3 text-sm">
      <p className="text-ink-soft">接下来是敏感操作，请输入密码验证身份。</p>
      {/* The username field lets password managers fill the right entry. */}
      <input type="email" value={me?.email ?? ''} readOnly autoComplete="username" className="sr-only" tabIndex={-1} />
      <input type="password" autoFocus value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" placeholder="密码"
        className="w-full h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent" />
      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={() => settle(false)}>取消</Button>
        <Button type="submit" variant="solid" disabled={busy || !password}>{busy ? '验证中…' : '验证'}</Button>
      </div>
    </form>
  )
}
