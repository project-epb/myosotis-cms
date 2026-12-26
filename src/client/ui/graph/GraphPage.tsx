import { Suspense, lazy, useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft } from 'lucide-react'
import { ApiError, api } from '../../api'
import type { PageGraph } from '@/shared/graph'
import { Button, Spinner, cx } from '../primitives'
import { useLoading } from '../skeletons'

const load = () => import('./RelationGraph')
const RelationGraph = lazy(load)
const DEPTHS = [1, 2, 3]

/** The pages around one page and how they are linked, filling the window. The picture itself loads only here. */
export function GraphPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const depth = DEPTHS.find(d => String(d) === params.get('depth')) ?? 2
  // The last answer stays while the next one loads, so the picture can move on from it.
  const [graph, setGraph] = useState<PageGraph | null>(null)
  const [error, setError] = useState<{ text: string, retry: boolean } | null>(null)
  const [tries, setTries] = useState(0)
  const [loading, setLoading] = useState(true)
  const { skeleton: slow } = useLoading(loading, 300)
  useEffect(() => { void load() }, [])
  useEffect(() => {
    let current = true
    setLoading(true)
    setError(null)
    api<PageGraph>(`/api/pages/${id}/graph?depth=${depth}`)
      .then(g => { if (current) setGraph(g) }, e => {
        if (current) setError(e instanceof ApiError && e.status === 404 ? { text: '页面不存在，或已被删除。', retry: false } : { text: '没能读取这一页的关系，请检查网络。', retry: true })
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [id, depth, tries])

  const centre = graph?.nodes[0]
  const title = centre?.id === id ? centre!.title || '未命名' : graph?.nodes.find(n => n.id === id)?.title ?? (error ? '返回' : '…')
  return (
    <div className="h-[calc(100dvh-var(--myo-top,0px))] flex flex-col">
      <div className="h-12 shrink-0 flex items-center gap-2 px-4 pl-12">
        <Link to={`/p/${id}`} className="min-w-0 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} className="shrink-0" /><span className="truncate">{title}</span></Link>
        <span className="shrink-0 text-[13px] text-ink-soft">· 关系图</span>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {slow && graph && <Spinner />}
          <div role="group" aria-label="显示几层关系" className="flex rounded-md bg-sunken p-0.5">
            {DEPTHS.map(d => (
              <button key={d} aria-pressed={d === depth} onClick={() => setParams(now => { now.set('depth', String(d)); return now }, { replace: true })}
                className={cx('h-6 px-2 rounded text-xs', d === depth ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink')}>{d} 层</button>
            ))}
          </div>
        </div>
      </div>
      <div className="relative flex-1 min-h-0">
        {error ? (
          <Notice title={error.text}>{error.retry && <Button variant="outline" size="sm" onClick={() => setTries(tries + 1)}>重试</Button>}</Notice>
        ) : !graph ? slow && <Notice><Spinner /></Notice>
        : graph.nodes.length === 1 ? (
          <Notice title="这一页还没有和别的页面联系起来">在正文、文本属性或关联属性里提到别的页面，它们就会出现在这里。</Notice>
        ) : (
          <Suspense>
            <RelationGraph graph={graph} onCentre={to => navigate(`/p/${to}/graph?depth=${depth}`)} />
          </Suspense>
        )}
        {!error && graph?.truncated && <div className="absolute bottom-1 left-2.5 px-1.5 py-0.5 rounded-md bg-paper/90 text-[11px] text-muted pointer-events-none">相关的页面太多，只画了离得最近的 {graph.nodes.length} 个</div>}
      </div>
    </div>
  )
}

function Notice({ title, children }: { title?: string, children?: React.ReactNode }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-8 pb-12 text-center text-[13px] text-muted">
      {title && <div className="text-[15px] text-ink-soft">{title}</div>}
      {children}
    </div>
  )
}
