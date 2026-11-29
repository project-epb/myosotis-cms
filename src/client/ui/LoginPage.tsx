import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError } from '../api'
import { iconUrl, loadInstance, useInstance } from '../instance'
import { Button } from './primitives'

/** Sign-in; on a fresh instance opened for registration, creating the owner account instead. */
export function LoginPage() {
  const instance = useInstance()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const register = instance.canRegister

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (register) await api('/api/auth/sign-up/email', { body: { name: name || email, email, password } })
      else await api('/api/auth/sign-in/email', { body: { email, password } })
      await loadInstance()
      navigate('/')
    } catch (err) {
      const message = err instanceof ApiError ? (err.body as { message?: string } | undefined)?.message : undefined
      setError(register ? (message ?? '创建失败') : err instanceof ApiError && err.status === 401 ? '邮箱或密码不对' : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  const field = 'w-full h-10 px-3 rounded-lg border border-line bg-surface outline-none focus:border-accent mb-4'
  return (
    <div className="h-full flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-xs">
        <img src={iconUrl(instance.icon)} alt="" className="size-10 rounded-lg object-contain mb-3" />
        <div className="font-serif text-2xl font-semibold tracking-wide mb-1">{instance.name}</div>
        <div className="text-sm text-muted mb-8">{register ? '创建所有者账号。这是本站的第一个也是唯一的账号，创建后注册自动关闭。' : '登录'}</div>
        {register && (
          <>
            <label className="block text-[13px] text-muted mb-1">名字</label>
            <input value={name} onChange={e => setName(e.target.value)} autoComplete="name" className={field} />
          </>
        )}
        <label className="block text-[13px] text-muted mb-1">邮箱</label>
        <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="username" required className={field} />
        <label className="block text-[13px] text-muted mb-1">密码</label>
        <input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 8 : undefined}
          className={field.replace('mb-4', 'mb-6')} />
        {error && <div className="text-sm text-danger mb-3">{error}</div>}
        <Button variant="solid" className="w-full justify-center h-10" disabled={busy}>{busy ? '请稍候…' : register ? '创建并登录' : '登录'}</Button>
      </form>
    </div>
  )
}
