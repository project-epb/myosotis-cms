import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Fingerprint } from 'lucide-react'
import { documentTitle } from '@/shared/page-meta'
import { iconUrl, loadInstance, useInstance } from '../instance'
import { useBrowserTab } from './browserTab'
import { authClient, devSignIn, inOAuthFlow } from '../auth'
import { backTo } from '../signInPath'
import { clearCopies } from '../localCopy'
import { Button } from './primitives'
import { useReadOnly } from '../readOnly'
import { readOnlyLoginText } from '@/shared/read-only'

type AuthResult = { data: unknown, error: { status?: number, code?: string, message?: string } | null }

/** Why GitHub sent the browser back here (better-auth's `error` query). */
function githubError(error: string | null) {
  if (!error) return ''
  // An unlinked GitHub account while registration is closed (`account_not_linked` when its email matches this
  // account's): it is never turned into a new account nor linked by email.
  if (/signup|not_linked/i.test(error)) return '网站暂时未开启注册功能。已有账号可以登录后在「账号」页绑定 GitHub。'
  return `GitHub 登录失败（${error}）`
}

/**
 * Sign-in by password, passkey or GitHub; on a fresh instance opened for registration, creating the owner account
 * instead. Reached from an OAuth authorization, signing in carries on to the app rather than opening this one.
 */
export function LoginPage() {
  const instance = useInstance()
  useBrowserTab(documentTitle('登录', instance.name), iconUrl(instance.icon))
  // Being here means signed out: whoever signs in next must not start from the last person's pages.
  useEffect(() => { void clearCopies(true) }, [])
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(() => githubError(new URLSearchParams(location.search).get('error')))
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  // Read once: by the time a second sign-in call finishes, the first may have left this address.
  const [to] = useState(backTo)
  const register = instance.canRegister
  const readOnly = useReadOnly()

  const finish = async (r: AuthResult, fallback: string) => {
    if (r.error) {
      setError(r.error.status === 401 ? '邮箱或密码不对' : r.error.message || fallback)
      return
    }
    // The OAuth plugin answers with where to go next and the client follows it.
    if (inOAuthFlow()) return
    await loadInstance()
    navigate(to, { replace: true })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (register) await finish(await authClient.signUp.email({ name: name || email, email, password }), '创建失败')
      else await finish(await authClient.signIn.email({ email, password }), '登录失败')
    } finally {
      setBusy(false)
    }
  }

  const passkey = async (autoFill = false) => {
    if (!autoFill) setError('')
    const r = await authClient.signIn.passkey({ autoFill })
    // Dismissing the browser's prompt is not an error worth showing.
    const code = (r.error as { code?: string } | null)?.code
    if (code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED') return
    await finish(r, 'Passkey 登录失败')
  }

  useEffect(() => {
    // An OAuth authorization is carried on by better-auth's own sign-in calls, which this is not.
    if (register || inOAuthFlow()) return
    void devSignIn().then(ok => { if (ok) void finish({ data: null, error: null }, '') })
  }, [register]) // eslint-disable-line react-hooks/exhaustive-deps

  // Offers saved passkeys in the email field's autofill.
  useEffect(() => {
    if (register) return
    void (async () => {
      if (await window.PublicKeyCredential?.isConditionalMediationAvailable?.()) void passkey(true)
    })()
  }, [register]) // eslint-disable-line react-hooks/exhaustive-deps

  const github = async () => {
    setError('')
    // The callback continues an OAuth authorization by itself; outside one it lands on `to`.
    const r = await authClient.signIn.social({ provider: 'github', callbackURL: to, errorCallbackURL: to === '/' ? '/login' : `/login?to=${encodeURIComponent(to)}` })
    if (r.error) setError(r.error.message || 'GitHub 登录失败')
  }

  const field = 'w-full h-10 px-3 rounded-lg border border-line bg-surface outline-none focus:border-accent mb-4'
  return (
    <div className="h-full flex items-center justify-center px-4">
      <div className="w-full max-w-xs">
        <form onSubmit={submit}>
          <img src={iconUrl(instance.icon)} alt="" className="size-10 rounded-lg object-contain mb-3" />
          <div className="font-serif text-2xl font-semibold tracking-wide mb-1">{instance.name}</div>
          <div className="text-sm text-muted mb-8">{register ? '创建所有者账号。这是本站的第一个也是唯一的账号，创建后注册自动关闭。' : inOAuthFlow() ? '登录以继续授权' : '登录'}</div>
          {register && (
            <>
              <label className="block text-[13px] text-muted mb-1">名字</label>
              <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" className={field} />
            </>
          )}
          <label className="block text-[13px] text-muted mb-1">邮箱</label>
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete={register ? 'username' : 'username webauthn'} required className={field} />
          <label className="block text-[13px] text-muted mb-1">密码</label>
          <input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : undefined}
            className={field.replace('mb-4', 'mb-6')} />
          {readOnly ? <div role="status" className="text-sm mb-3">{readOnlyLoginText(readOnly)}</div>
            : error && <div className="text-sm text-danger mb-3">{error}</div>}
          <Button variant="solid" className="w-full justify-center h-10" disabled={busy || !!readOnly}>{busy ? '请稍候…' : register ? '创建并登录' : '登录'}</Button>
        </form>
        {!register && !readOnly && (
          <div className="mt-4 space-y-2">
            <div className="flex items-center gap-3 text-xs text-muted"><span className="flex-1 border-t border-line" />或<span className="flex-1 border-t border-line" /></div>
            <Button className="w-full justify-center h-10" onClick={() => void passkey()}><Fingerprint size={16} /> 用 Passkey 登录</Button>
            {instance.github && <Button className="w-full justify-center h-10" onClick={() => void github()}><GithubMark /> 用 GitHub 登录</Button>}
          </div>
        )}
      </div>
    </div>
  )
}

/** lucide has no brand icons. */
function GithubMark() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}
