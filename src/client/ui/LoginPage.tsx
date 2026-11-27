import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError } from '../api'
import { Button } from './primitives'

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/sign-in/email', { body: { email, password } })
      navigate('/')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? '邮箱或密码不对' : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="h-full flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-xs">
        <div className="font-serif text-2xl font-semibold tracking-wide mb-1">sili</div>
        <div className="text-sm text-muted mb-8">设定集与内容后台</div>
        <label className="block text-[13px] text-muted mb-1">邮箱</label>
        <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="username" required
          className="w-full h-10 px-3 rounded-lg border border-line bg-surface outline-none focus:border-accent mb-4" />
        <label className="block text-[13px] text-muted mb-1">密码</label>
        <input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="current-password" required
          className="w-full h-10 px-3 rounded-lg border border-line bg-surface outline-none focus:border-accent mb-6" />
        {error && <div className="text-sm text-danger mb-3">{error}</div>}
        <Button variant="solid" className="w-full justify-center h-10" disabled={busy}>{busy ? '登录中…' : '登录'}</Button>
      </form>
    </div>
  )
}
