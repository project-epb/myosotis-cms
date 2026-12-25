import { useEffect, useState } from 'react'
import { Copy, ExternalLink, Globe, Link2 } from 'lucide-react'
import { api } from '../../api'
import { useNode, useWorkspaces } from '../../store'
import { Button, Modal, Spinner, cx, formatTime, useOnce } from '../primitives'

/** Unlisted read links: anyone with the link can read this page, whatever its visibility. */
export function ShareDialog({ open, pageId, workspaceId, slug, onClose }: { open: boolean, pageId: string, workspaceId: string, slug: string | null, onClose: () => void }) {
  const [links, setLinks] = useState<{ token: string, createdAt: number }[] | null>(null)
  const [copied, setCopied] = useState('')
  const [revoking, setRevoking] = useState<string | null>(null)
  const load = () => api<{ token: string, createdAt: number }[]>(`/api/pages/${pageId}/shares`).then(setLinks)
  useEffect(() => { if (open) void load() }, [open, pageId])
  const url = (token: string) => `${location.origin}/share/${token}`
  const copyText = (key: string, text: string) => { void navigator.clipboard.writeText(text); setCopied(key) }
  const copy = (token: string) => copyText(token, url(token))
  const [create, creating] = useOnce(async () => {
    const { token } = await api<{ token: string }>(`/api/pages/${pageId}/shares`, { body: {} })
    await load()
    copy(token)
  })
  const revoke = async (token: string) => {
    setRevoking(token)
    try { await api(`/api/shares/${token}`, { method: 'DELETE' }); await load() } finally { setRevoking(null) }
  }
  // Published to the web: the public site's address too; the page's tree entry knows (inherited publication included).
  const isPublic = useNode(pageId)?.isPublic
  const ws = useWorkspaces().find(w => w.id === workspaceId)
  const site = isPublic && ws ? `${location.origin}/s/${encodeURIComponent(ws.alias ?? ws.id)}/${encodeURIComponent(slug ?? pageId)}` : null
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
        <p className="text-[13px] text-muted">拿到链接的人可以阅读这个页面（不含编辑），与页面是否公开无关；页面里指向其他页面的链接，只有公开站点上能看到的才可以点。撤销后链接立刻失效。</p>
        <Button variant="solid" size="sm" disabled={creating} onClick={() => void create()}>{creating ? <Spinner /> : <Link2 size={13} />} {creating ? '生成中…' : '生成新链接并复制'}</Button>
        <ul className="divide-y divide-line border-y border-line empty:border-0">
          {links?.map(l => (
            <li key={l.token} className={cx('flex items-center gap-2 py-2', revoking === l.token && 'opacity-60')}>
              <code className="font-mono text-xs truncate flex-1">{url(l.token)}</code>
              <span className="text-[11px] text-muted shrink-0">{formatTime(l.createdAt)}</span>
              <Button size="sm" onClick={() => copy(l.token)}>{copied === l.token ? '已复制' : <Copy size={13} />}</Button>
              <Button size="sm" variant="danger" disabled={revoking === l.token} onClick={() => void revoke(l.token)} title="撤销">{revoking === l.token ? <Spinner /> : '撤销'}</Button>
            </li>
          ))}
        </ul>
        {links && !links.length && <div className="text-xs text-muted">还没有分享链接</div>}
      </div>
    </Modal>
  )
}
