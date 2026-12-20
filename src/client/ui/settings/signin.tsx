import { useEffect, useState } from 'react'
import { Fingerprint, Pencil, Trash2 } from 'lucide-react'
import { authClient } from '../../auth'
import { useInstance } from '../../instance'
import { Button, ConfirmModal, formatTime } from '../primitives'
import { isStaleSession, withFreshSession } from '../Reauth'

interface Passkey { id: string, name?: string | null, createdAt?: string | Date | null }

const errorText = (e: { message?: string } | null | undefined, fallback: string) => e?.message || fallback

/** Passkeys and GitHub: ways to sign in that the account page binds (spec: 2026-12-20-oauth-and-passkey). */
export function SignInMethods() {
  const instance = useInstance()
  return (
    <div className="space-y-8">
      <Passkeys />
      {instance.github && <GithubLink />}
    </div>
  )
}

function Passkeys() {
  const [keys, setKeys] = useState<Passkey[]>([])
  const [error, setError] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [removing, setRemoving] = useState<Passkey | null>(null)
  const load = async () => { const r = await authClient.passkey.listUserPasskeys(); if (r.data) setKeys(r.data as Passkey[]) }
  useEffect(() => { void load() }, [])

  const add = async () => {
    setError('')
    // Registering needs a recent sign-in; withFreshSession asks for one and retries.
    const r = await withFreshSession(() => authClient.passkey.addPasskey({ name: deviceName() }))
    const code = (r?.error as { code?: string } | null | undefined)?.code
    if (isStaleSession(r)) setError('需要重新验证身份才能添加 Passkey')
    else if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') setError('这台设备或密码管理器已经添加过 Passkey 了')
    else if (r?.error && code !== 'AUTH_CANCELLED' && code !== 'ERROR_CEREMONY_ABORTED') setError(errorText(r.error, '添加失败'))
    void load()
  }
  const rename = async (id: string) => {
    setRenaming(null)
    const name = draft.trim()
    if (!name) return
    const r = await authClient.passkey.updatePasskey({ id, name })
    if (r.error) setError(errorText(r.error, '改名失败'))
    void load()
  }
  const remove = async (k: Passkey) => {
    const r = await authClient.passkey.deletePasskey({ id: k.id })
    void load()
    if (r.error) throw new Error(errorText(r.error, '删除失败'))
  }

  return (
    <div>
      <h2 className="text-[15px] font-medium mb-1">Passkey</h2>
      <p className="text-[13px] text-muted mb-3">用设备的指纹、面容或系统密码登录，不用输入邮箱和密码。每台设备或密码管理器各添加一个。</p>
      <ul className="divide-y divide-line border-y border-line mb-3">
        {keys.map(k => (
          <li key={k.id} className="flex items-center gap-3 py-2 text-sm">
            <Fingerprint size={14} className="text-muted shrink-0" />
            {renaming === k.id
              ? <input autoFocus value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => void rename(k.id)}
                  onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null) }}
                  className="flex-1 h-7 rounded border border-line bg-surface px-2 text-sm outline-none focus:border-accent" />
              : <span className="flex-1 truncate">{k.name || 'Passkey'}</span>}
            {k.createdAt && <span className="text-xs text-muted tabular-nums">添加于 {formatTime(new Date(k.createdAt).getTime())}</span>}
            <Button size="sm" title="改名" onClick={() => { setDraft(k.name ?? ''); setRenaming(k.id) }}><Pencil size={13} /></Button>
            <Button size="sm" variant="danger" title="删除" onClick={() => setRemoving(k)}><Trash2 size={13} /></Button>
          </li>
        ))}
        {!keys.length && <li className="py-2 text-sm text-muted">还没有 Passkey</li>}
      </ul>
      {error && <p className="text-xs text-danger mb-2">{error}</p>}
      <Button onClick={() => void add()}><Fingerprint size={14} /> 添加 Passkey</Button>
      <ConfirmModal open={!!removing} title="删除 Passkey" confirmLabel="删除" onClose={() => setRemoving(null)} onConfirm={() => remove(removing!)}>
        删除「{removing?.name || 'Passkey'}」后，它不能再登录这个账号。
      </ConfirmModal>
    </div>
  )
}

/** A default name for a new passkey: which kind of device made it. */
function deviceName() {
  const ua = navigator.userAgent
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '设备'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return browser ? `${os} · ${browser}` : os
}

function GithubLink() {
  /** The linked GitHub account's row id, '' when none, null while loading. */
  const [linked, setLinked] = useState<string | null>(null)
  const [unlinking, setUnlinking] = useState(false)
  const [error, setError] = useState(() => {
    // Back from GitHub after a failed link.
    const e = new URLSearchParams(location.search).get('error')
    return e ? `绑定失败（${e}）。这个 GitHub 账号可能已经绑定在别的账号上。` : ''
  })
  const load = async () => {
    const r = await authClient.listAccounts()
    setLinked(r.data?.find(a => a.providerId === 'github')?.id ?? '')
  }
  useEffect(() => { void load() }, [])
  const link = async () => {
    setError('')
    const r = await authClient.linkSocial({ provider: 'github', callbackURL: '/settings/me/account', errorCallbackURL: '/settings/me/account' })
    if (r.error) setError(errorText(r.error, '绑定失败'))
  }
  const unlink = async () => {
    const r = await withFreshSession(() => authClient.unlinkAccount({ accountId: linked! }))
    void load()
    if (isStaleSession(r)) throw new Error('需要重新验证身份才能解绑')
    if (r.error) throw new Error(errorText(r.error, '解绑失败'))
  }
  if (linked === null) return null
  return (
    <div>
      <h2 className="text-[15px] font-medium mb-1">GitHub</h2>
      <p className="text-[13px] text-muted mb-3">{linked ? '已绑定，可以用 GitHub 登录。' : '绑定后可以用 GitHub 登录。没有绑定的 GitHub 账号不能登录，也不会自动创建新账号。'}</p>
      {error && <p className="text-xs text-danger mb-2">{error}</p>}
      {linked ? <Button onClick={() => setUnlinking(true)}>解绑 GitHub</Button> : <Button onClick={() => void link()}>绑定 GitHub</Button>}
      <ConfirmModal open={unlinking} title="解绑 GitHub" confirmLabel="解绑" onClose={() => setUnlinking(false)} onConfirm={unlink}>
        解绑后，不能再用这个 GitHub 账号登录。
      </ConfirmModal>
    </div>
  )
}
