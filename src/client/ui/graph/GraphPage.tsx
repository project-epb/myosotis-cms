import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, ArrowUpDown, ChevronUp } from 'lucide-react'
import { ApiError, api } from '../../api'
import { UNLINKED_MAX, type PageGraph } from '@/shared/graph'
import { NodeIcon } from '../doc/PageMedia'
import { usePageLink } from '../peek'
import { Button, Popover, Spinner, cx } from '../primitives'
import { useLoading } from '../skeletons'

const load = () => import('./RelationGraph')
const RelationGraph = lazy(load)
const DEPTHS = [1, 2, 3]

type Collection = NonNullable<PageGraph['collection']>
/** The answer, with what stands it in layers when it was asked by a property. */
type Shown = PageGraph & { arrange?: typeof import('./layers').arrange }

/**
 * The pages around one page, or the members of a collection, and how they are linked, filling the window. The picture
 * itself loads only here. What the reader chose is in the address: `depth` for a page; for a collection `outer`,
 * `by` (the property that makes layers) and `flip`.
 */
export function GraphPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const depth = DEPTHS.find(d => String(d) === params.get('depth')) ?? 2
  const outer = params.get('outer') === '1', by = params.get('by'), flip = params.get('flip') === '1'
  // The last answer stays while the next one loads, so the picture can move on from it.
  const [graph, setGraph] = useState<Shown | null>(null)
  const [of, setOf] = useState<string>()
  const [error, setError] = useState<{ text: string, retry: boolean } | null>(null)
  const [tries, setTries] = useState(0)
  const [loading, setLoading] = useState(true)
  const { skeleton: slow } = useLoading(loading, 300)
  useEffect(() => { void load() }, [])
  useEffect(() => {
    let current = true
    setLoading(true)
    setError(null)
    const query = new URLSearchParams({ depth: String(depth), ...(outer && { outer: '1' }), ...(by && { by }) })
    api<PageGraph>(`/api/pages/${id}/graph?${query}`)
      .then(async g => g.collection?.by ? { ...g, arrange: (await import('./layers')).arrange } : g)
      .then(g => { if (current) { setGraph(g); setOf(id) } }, e => {
        if (current) setError(e instanceof ApiError && e.status === 404 ? { text: '页面不存在，或已被删除。', retry: false } : { text: '没能读取这一页的关系，请检查网络。', retry: true })
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [id, depth, outer, by, tries])

  const set = (values: Record<string, string | null>) => setParams(now => {
    for (const [k, v] of Object.entries(values)) { if (v === null) now.delete(k); else now.set(k, v) }
    return now
  }, { replace: true })
  const here = of === id ? graph : null, collection = here?.collection
  // Another property starts unturned; the picture still there while it loads must not turn over first.
  const turned = useRef(flip)
  if (graph && (graph.collection?.by ?? null) === by) turned.current = flip
  const title = here ? (collection ?? here.nodes[0]).title || '未命名' : graph?.nodes.find(n => n.id === id)?.title ?? (error ? '返回' : '…')
  return (
    <div className="h-[calc(100dvh-var(--myo-top,0px))] flex flex-col">
      <div className="min-h-12 shrink-0 flex flex-wrap items-center gap-x-4 px-4">
        <div className="h-12 min-w-0 flex-1 flex items-center gap-2 pl-8">
          <Link to={`/p/${id}`} className="min-w-0 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} className="shrink-0" /><span className="truncate">{title}</span></Link>
          <span className="shrink-0 text-[13px] text-ink-soft">· 关系图</span>
        </div>
        {slow && graph && <Spinner />}
        {collection ? !!(collection.unlinked.total || here.nodes.length) && <CollectionChoices collection={collection} outer={outer} flip={flip} set={set} />
        : graph && !graph.collection && <Choice label="显示几层关系" value={depth} options={DEPTHS.map(d => [d, `${d} 层`])} onPick={d => set({ depth: String(d) })} />}
      </div>
      <div className="relative flex-1 min-h-0">
        {error ? (
          <Notice title={error.text}>{error.retry && <Button variant="outline" size="sm" onClick={() => setTries(tries + 1)}>重试</Button>}</Notice>
        ) : !graph ? slow && <Notice><Spinner /></Notice>
        : graph.collection && !graph.nodes.length ? <NoLines collection={graph.collection} outer={outer} onOuter={() => set({ outer: '1' })} />
        : !graph.collection && graph.nodes.length === 1 ? (
          <Notice title="这一页还没有和别的页面联系起来">在正文、文本属性或关联属性里提到别的页面，它们就会出现在这里。</Notice>
        ) : (
          <Suspense>
            <RelationGraph graph={graph} arrange={graph.arrange} flip={turned.current} onCentre={to => navigate(`/p/${to}/graph${graph.collection ? '' : `?depth=${depth}`}`)} />
          </Suspense>
        )}
        {!error && graph && (
          <div className="absolute bottom-1.5 left-2.5 flex flex-col items-start gap-1 pointer-events-none">
            {!!graph.nodes.length && !!graph.collection?.unlinked.total && <Unlinked key={id} collection={graph.collection} />}
            {graph.truncated && <div className="px-1.5 py-0.5 rounded-md bg-paper/90 text-[11px] text-muted">{graph.collection ? `有关系的页面太多，只画了连线较多的 ${graph.nodes.length} 个` : `相关的页面太多，只画了离得最近的 ${graph.nodes.length} 个`}</div>}
          </div>
        )}
      </div>
    </div>
  )
}

function Choice<T extends string | number>({ label, value, options, onPick }: { label: string, value: T, options: [T, string][], onPick: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="shrink-0 flex rounded-md bg-sunken p-0.5">
      {options.map(([v, name]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}
          className={cx('h-6 pointer-coarse:h-8 px-2 rounded text-xs whitespace-nowrap', v === value ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink')}>{name}</button>
      ))}
    </div>
  )
}

/** On a narrow screen they take a row of their own. */
function CollectionChoices({ collection: { properties, by }, outer, flip, set }: { collection: Collection, outer: boolean, flip: boolean, set: (values: Record<string, string | null>) => void }) {
  return (
    <div className="max-sm:w-full max-sm:pb-2 min-w-0 flex flex-wrap items-center gap-2">
      {by ? (
        <div className="min-w-0 flex items-center gap-1 text-xs text-ink-soft">
          {properties.length > 1 ? (
            <select aria-label="按哪个属性分层" value={by} onChange={e => set({ by: e.target.value, flip: null })} className="h-7 pointer-coarse:h-9 min-w-0 max-w-36 rounded-md bg-sunken px-1.5 outline-none">
              {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : <span className="truncate max-w-36">{properties[0].name}</span>}
          <button type="button" title="上下翻转" onClick={() => set({ flip: flip ? null : '1' })} className="shrink-0 inline-flex items-center gap-1 h-7 pointer-coarse:h-9 px-1.5 rounded-md hover:bg-sunken hover:text-ink">
            {flip ? '在下' : '在上'}<ArrowUpDown size={12} />
          </button>
        </div>
      ) : <Choice label="画哪些页面" value={outer ? 'outer' : 'members'} options={[['members', '只看成员'], ['outer', '含集合外']]} onPick={v => set({ outer: v === 'outer' ? '1' : null })} />}
      {properties.length > 0 && <Choice label="排法" value={by ? 'layers' : 'net'} options={[['net', '网状'], ['layers', '分层']]} onPick={v => set({ by: v === 'net' ? null : by ?? properties[0].id })} />}
    </div>
  )
}

function NoLines({ collection: { unlinked, properties, by, outside }, outer, onOuter }: { collection: Collection, outer: boolean, onOuter: () => void }) {
  if (!unlinked.total) return <Notice title="这个集合还没有成员" />
  if (by) return <Notice title={`还没有成员填写「${properties.find(p => p.id === by)!.name}」`}>在成员的这个属性里选上集合里的另一页，它们就会按上下级排开。</Notice>
  if (outer) return <Notice title="成员还没有和别的页面联系起来">在成员的正文、文本属性或关联属性里提到别的页面，它们就会出现在这里。</Notice>
  return (
    <Notice title="成员之间还没有关系">
      在成员的正文、文本属性或关联属性里提到集合里的另一页，它们就会连起来。
      {outside && <Button variant="outline" size="sm" className="mt-2" onClick={onOuter}>看看和集合外的关系</Button>}
    </Notice>
  )
}

/** The members without a line, out of the picture's way. */
function Unlinked({ collection: { unlinked: { total, pages }, properties, by } }: { collection: Collection }) {
  const [open, setOpen] = useState(false)
  const pageLink = usePageLink()
  const name = properties.find(p => p.id === by)?.name
  return (
    <div className="pointer-events-auto">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 h-7 pointer-coarse:h-9 px-2.5 rounded-lg border border-line bg-surface text-xs text-ink-soft hover:text-ink">
        另有 {total} 页没有{name ? `「${name}」` : ''}关系<ChevronUp size={12} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-72 max-h-[60dvh]!">
        <ul>
          {pages.map(p => {
            const link = pageLink(p.id)
            return (
              <li key={p.id} className="[content-visibility:auto] [contain-intrinsic-size:auto_2rem]">
                <Link {...link} onClick={e => { link.onClick(e); setOpen(false) }} className="flex items-center gap-2 h-8 pointer-coarse:h-10 px-2 rounded-md text-sm hover:bg-sunken">
                  <NodeIcon node={p} /><span className="truncate">{p.title || '未命名'}</span>
                </Link>
              </li>
            )
          })}
        </ul>
        {total > pages.length && <div className="px-2 py-1.5 text-xs text-muted">只列出前 {UNLINKED_MAX} 页</div>}
      </Popover>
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
