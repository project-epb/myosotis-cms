import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Globe, Link2, Plus } from 'lucide-react'
import { api } from '../../api'
import { Button, Modal, Spinner, useOnce } from '../primitives'
import { AddressField, CopyButton, ShareLinkCard, type ShareLink } from '../ShareLinkCard'

/** Unlisted read links: anyone with the link can read this page, and what its settings add, whatever their visibility. */
export function ShareDialog({ open, page, onClose }: { open: boolean, page: { id: string, kind: string }, onClose: () => void }) {
  const [links, setLinks] = useState<ShareLink[] | null>(null)
  // The page's address on the public site, when it is published. Only the server knows it: the home page has none of its own.
  const [site, setSite] = useState<string | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    setLinks(null); setFresh(null); setError('')
    void api<{ site: string | null, links: ShareLink[] }>(`/api/pages/${page.id}/shares`)
      .then(r => { setSite(r.site && location.origin + r.site); setLinks(r.links) }, e => setError(e instanceof Error ? e.message : '读取失败'))
  }, [open, page.id])
  const [create, creating] = useOnce(async () => {
    setError('')
    try {
      const link = await api<ShareLink>(`/api/pages/${page.id}/shares`, { body: { contents: true, subpages: true } })
      // Some browsers no longer count this as part of the click; the card has a button for it.
      const copied = await navigator.clipboard.writeText(`${location.origin}/share/${link.token}`).then(() => true, () => false)
      setFresh(copied ? link.token : null)
      setLinks(l => [link, ...l ?? []])
    } catch (e) { setError(e instanceof Error ? e.message : '创建失败') }
  })
  return (
    <Modal open={open} onClose={onClose} title="分享">
      <div className="px-5 pb-5 text-sm space-y-3">
        {site && (
          <div className="rounded-lg border border-accent/30 bg-accent-soft/50 px-3 py-2.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[13px] text-accent"><Globe size={13} /> 这一页已经公开，直接发公开网址就行</div>
            <div className="flex items-center gap-2"><AddressField value={site} /><CopyButton text={site} /></div>
          </div>
        )}
        {links && !links.length && (
          <div className="rounded-lg border border-dashed border-line px-4 py-5 text-center space-y-3">
            <p className="text-[13px] text-muted">拿到链接的人不用登录就能阅读，不能编辑。<br />默认包含页面里显示的内容和{page.kind === 'collection' ? '每个条目' : '子页面'}，永久有效，创建后可以改。</p>
            <Button variant="solid" disabled={creating} onClick={() => void create()}>{creating ? <Spinner /> : <Link2 size={14} />} 创建链接并复制</Button>
          </div>
        )}
        {links?.map(l => (
          <ShareLinkCard key={l.token} link={l} page={page} fresh={l.token === fresh}
            onChange={n => setLinks(ls => ls!.map(x => x.token === n.token ? n : x))} onRevoked={() => setLinks(ls => ls!.filter(x => x.token !== l.token))} />
        ))}
        {links && links.length > 0 && (
          <div className="flex items-center justify-between">
            <Button size="sm" disabled={creating} onClick={() => void create()}>{creating ? <Spinner /> : <Plus size={13} />} 再建一条</Button>
            <Link to="/settings/workspace/shares" onClick={onClose} className="text-xs text-muted hover:text-ink">管理全部链接</Link>
          </div>
        )}
        {!links && !error && <div className="py-4 text-center"><Spinner /></div>}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
