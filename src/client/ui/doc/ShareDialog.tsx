import { useEffect, useState } from 'react'
import { Copy, ExternalLink, Globe, Link2 } from 'lucide-react'
import { api } from '../../api'
import { Button, Modal, Spinner, cx, formatTime, useOnce } from '../primitives'

interface Reach { contents: boolean, subpages: boolean }
interface ShareLink extends Reach { token: string, createdAt: number, expiresAt: number | null }
interface Scope { contents: { id: string, title: string, as: 'page' | 'card' | 'rows' | 'all' }[], subpages: number, closed: number }
const AS = { page: '', card: '卡片', rows: '视图里的条目', all: '组件可读取全部条目' }

function ReachSwitches({ value, collection, disabled, onChange }: { value: Reach, collection: boolean, disabled?: boolean, onChange: (v: Reach) => void }) {
  const box = (key: keyof Reach, label: string) => (
    <label className="inline-flex items-center gap-1.5"><input type="checkbox" disabled={disabled} checked={value[key]} onChange={e => onChange({ ...value, [key]: e.target.checked })} className="accent-[var(--myo-accent)]" /> {label}</label>
  )
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">{box('contents', '包含页面里显示的内容')}{box('subpages', collection ? '可以打开每个条目' : '包含子页面')}</div>
}

/** When a link stops working. `at`: when it does now, for one that exists; undefined for one about to be made. */
function ExpirySelect({ at, days, disabled, onChange }: { at?: number | null, days?: number | null, disabled?: boolean, onChange: (days: number | null) => void }) {
  return (
    <select aria-label="有效期" disabled={disabled} value={at ? 'at' : days ?? 'never'} onChange={e => onChange(e.target.value === 'never' ? null : Number(e.target.value))} className="h-6 rounded border border-line bg-surface px-1 text-xs outline-none">
      {at && <option value="at" disabled>{formatTime(at)} 失效</option>}
      <option value="never">永久有效</option>
      {[1, 7, 30].map(d => <option key={d} value={d}>{d} 天后失效</option>)}
    </select>
  )
}

/** Unlisted read links: anyone with the link can read this page, and what its switches add, whatever their visibility. */
export function ShareDialog({ open, pageId, collection, onClose }: { open: boolean, pageId: string, collection: boolean, onClose: () => void }) {
  const [links, setLinks] = useState<ShareLink[] | null>(null)
  const [scope, setScope] = useState<Scope | null>(null)
  const [reach, setReach] = useState<Reach>({ contents: true, subpages: true })
  const [days, setDays] = useState<number | null>(null)
  // The page's address on the public site, when it is published. Only the server knows it: the home page has none of its own.
  const [site, setSite] = useState<string | null>(null)
  const [copied, setCopied] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const load = () => api<{ site: string | null, links: ShareLink[], scope: Scope }>(`/api/pages/${pageId}/shares`)
    .then(r => { setSite(r.site && location.origin + r.site); setLinks(r.links); setScope(r.scope) })
  useEffect(() => { if (open) void load() }, [open, pageId])
  const url = (token: string) => `${location.origin}/share/${token}`
  const copyText = (key: string, text: string) => { void navigator.clipboard.writeText(text); setCopied(key) }
  const copy = (token: string) => copyText(token, url(token))
  const [create, creating] = useOnce(async () => {
    const { token } = await api<{ token: string }>(`/api/pages/${pageId}/shares`, { body: { ...reach, days } })
    await load()
    copy(token)
  })
  const revoke = async (token: string) => {
    setBusy(token)
    try { await api(`/api/shares/${token}`, { method: 'DELETE' }); await load() } finally { setBusy(null) }
  }
  const change = async (token: string, { contents, subpages }: Reach, days?: number | null) => {
    setBusy(token)
    try { await api(`/api/shares/${token}`, { method: 'PATCH', body: { contents, subpages, days } }); await load() } finally { setBusy(null) }
  }
  return (
    <Modal open={open} onClose={onClose} title="分享链接">
      <div className="px-5 pb-5 text-sm space-y-3">
        {site && (
          <div className="rounded-lg border border-accent/30 bg-accent-soft/50 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[13px] text-accent"><Globe size={13} /> 已公开发布，任何人都能在公开站点阅读</div>
            <div className="flex items-center gap-2">
              <code className="font-mono text-xs truncate flex-1">{site}</code>
              <Button size="sm" onClick={() => copyText('site', site)}>{copied === 'site' ? '已复制' : <Copy size={13} />}</Button>
              <a href={site} target="_blank" rel="noreferrer" title="在新标签页打开" className="inline-flex items-center justify-center size-7 rounded-md text-ink-soft hover:bg-sunken"><ExternalLink size={13} /></a>
            </div>
          </div>
        )}
        <p className="text-[13px] text-muted">拿到链接的人可以阅读这个页面（不含编辑），与页面是否公开无关。撤销后链接立刻失效。</p>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <ReachSwitches value={reach} collection={collection} onChange={setReach} />
          <ExpirySelect days={days} onChange={setDays} />
        </div>
        {scope && (
          <div className="text-xs text-muted space-y-1.5">
            {reach.contents && scope.contents.length > 0 && (
              <div>
                会一并显示 {scope.contents.length} 个没有公开的页面：
                <ul className="mt-1 max-h-32 overflow-y-auto list-disc pl-4">
                  {scope.contents.map(p => <li key={p.id}>{p.title || '未命名'}{AS[p.as] && <span className={cx(p.as === 'all' && 'text-danger')}>（{AS[p.as]}）</span>}</li>)}
                </ul>
              </div>
            )}
            {reach.subpages && (scope.subpages > 0 || scope.closed > 0) && (
              <div>可以打开 {scope.subpages} 个下级页面{scope.closed > 0 && `；${scope.closed} 个单独设为不公开的页面和它们的下级除外`}</div>
            )}
          </div>
        )}
        <Button variant="solid" size="sm" disabled={creating} onClick={() => void create()}>{creating ? <Spinner /> : <Link2 size={13} />} {creating ? '生成中…' : '生成新链接并复制'}</Button>
        <ul className="divide-y divide-line border-y border-line empty:border-0">
          {links?.map(l => (
            <li key={l.token} className={cx('py-2 space-y-1.5', busy === l.token && 'opacity-60')}>
              <div className="flex items-center gap-2">
              <code className="font-mono text-xs truncate flex-1">{url(l.token)}</code>
              <span className="text-[11px] text-muted shrink-0">{formatTime(l.createdAt)}</span>
              <Button size="sm" onClick={() => copy(l.token)}>{copied === l.token ? '已复制' : <Copy size={13} />}</Button>
              <Button size="sm" variant="danger" disabled={busy === l.token} onClick={() => void revoke(l.token)} title="撤销">{busy === l.token ? <Spinner /> : '撤销'}</Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                <ReachSwitches value={l} collection={collection} disabled={busy === l.token} onChange={v => void change(l.token, v)} />
                <ExpirySelect at={l.expiresAt} disabled={busy === l.token} onChange={d => void change(l.token, l, d)} />
              </div>
            </li>
          ))}
        </ul>
        {links && !links.length && <div className="text-xs text-muted">还没有分享链接</div>}
      </div>
    </Modal>
  )
}
