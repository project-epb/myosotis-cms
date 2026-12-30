import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { FileText, Table2 } from 'lucide-react'
import { api } from '../../api'
import { wsApi } from '../../store'
import { RowsSkeleton, useLoading } from '../skeletons'
import { Button, Spinner, useOnce } from '../primitives'
import { ShareLinkCard, type ShareLink } from '../ShareLinkCard'

type Listed = ShareLink & { page: { id: string, title: string, kind: 'page' | 'collection' } }

/** The current workspace's share links, as a settings tab. */
export function Shares() {
  const [links, setLinks] = useState<Listed[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const loading = useLoading(!links)
  const [load, busy] = useOnce(async () => {
    try {
      const r = await api<{ links: Listed[], more: boolean }>(wsApi(`/shares?offset=${links?.length ?? 0}`))
      setLinks(l => [...l ?? [], ...r.links.filter(n => !l?.some(x => x.token === n.token))]); setMore(r.more)
    } catch (e) { setError(e instanceof Error ? e.message : '读取失败') }
  })
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section>
      <p className="text-[13px] text-muted mb-4">这个工作区里还有效的分享链接，只列出你有完全访问权限的页面。新链接在页面的「⋯」菜单里创建。</p>
      {error && <div className="mb-4 rounded bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}
      {loading.skeleton && !error && <RowsSkeleton />}
      {links && !links.length && <div className="text-sm text-muted">没有分享链接</div>}
      <div className={`space-y-3 ${loading.reveal}`}>
        {links?.map(l => (
          <ShareLinkCard key={l.token} link={l} page={l.page}
            heading={(
              <Link to={`/p/${l.page.id}`} className="inline-flex max-w-full items-center gap-1.5 font-medium hover:text-accent">
                {l.page.kind === 'collection' ? <Table2 size={14} className="text-muted shrink-0" /> : <FileText size={14} className="text-muted shrink-0" />}
                <span className="truncate">{l.page.title || '未命名'}</span>
              </Link>
            )}
            onChange={n => setLinks(ls => ls!.map(x => x.token === n.token ? { ...x, ...n } : x))} onRevoked={() => setLinks(ls => ls!.filter(x => x.token !== l.token))} />
        ))}
      </div>
      {more && <Button className="mt-3" disabled={busy} onClick={() => void load()}>{busy && <Spinner />} 加载更多</Button>}
    </section>
  )
}
