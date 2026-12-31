import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Code2, Paintbrush, Plus, Presentation, Table2, Waypoints, Workflow } from 'lucide-react'
import { api } from '../../api'
import { useChildren, loadMore } from '../../store'
import { createPageOptimistic, useUnsent } from '../../newPages'
import type { Draft } from '../PageRoute'
import { ConflictBanner, PublishRow, TitleInput, TopBar } from './PageChrome'
import { PageBody, useDraftRoom, useOwnProperties } from './BodyEditor'
import { SHOW_PARAM, SlideShow } from '../slides/SlideShow'
import type { PageRoom } from '../../room'
import { NodeIcon, PageCover, PageIconAndActions, ModelSuffix } from './PageMedia'
import { useOnce } from '../primitives'
import { useNear } from '../lazy'
import { PageStyles } from '../UserStyles'
import { PropertyPanel } from './PropertyPanel'
import { ComponentWorkbench } from './ComponentPage'
import { StyleWorkbench } from './StylePage'
import { useInPeek, usePageLink } from '../peek'
import { CSS_TEMPLATE } from '@/shared/css-template'
import { useInstance } from '../../instance'
import { contentModelOf, SYS } from '@/shared/model'
import { COMPONENT_TEMPLATE } from '@/shared/component-template'

// React Flow and the canvas come with the first one opened.
const CanvasPage = lazy(() => import('../canvas/CanvasPage'))

export function DocPage({ draft }: { draft: Draft }) {
  const data = draft.data!
  const room = useDraftRoom(draft)
  const model = contentModelOf(draft.draft.props ?? data.slots.props)
  const tsx = model === 'tsx'
  const unsent = !!useUnsent(data.page.id)
  const head = (
    <>
      <PageIconAndActions draft={draft} />
      <TitleInput draft={draft} />
      <div className={model === 'canvas' ? 'mt-1 mb-4' : 'mt-2 mb-6'}><PublishRow draft={draft} /></div>
      {data.collection && <PropertyPanel draft={draft} collection={data.collection} />}
    </>
  )
  const foot = (
    <>
      <ChildPages key={data.page.id} pageId={data.page.id} />
      {!unsent && <Backlinks pageId={data.page.id} />}
    </>
  )
  if (model === 'canvas') return (
    <div className="min-h-full" data-myo-tree={data.page.id}>
      <PageStyles draft={draft} />
      <TopBar draft={draft} room={room} />
      <ConflictBanner draft={draft} />
      <PageCover draft={draft} />
      <div className="px-5 sm:px-10 pt-3">{head}</div>
      <Suspense fallback={<div className="h-[68dvh] sm:h-[max(28rem,calc(100dvh-13.25rem))] border-y border-line" />}>
        <CanvasPage key={data.page.id} draft={draft} room={room} />
      </Suspense>
      <div className="max-w-3xl mx-auto px-5 sm:px-10 pb-32">{foot}</div>
    </div>
  )
  return (
    <div className="min-h-full" data-myo-tree={data.page.id}>
      <PageStyles draft={draft} />
      <TopBar draft={draft} room={room} />
      <ConflictBanner draft={draft} />
      <PageCover draft={draft} />
      {/* Side by side takes the whole width; what is above and below the body keeps the column it always has. */}
      <article className={`${tsx || model === 'slides' ? 'max-w-6xl [--column:67rem]' : 'max-w-3xl [--column:43rem]'} has-[[data-split]]:max-w-none mx-auto px-5 sm:px-10 pt-6 sm:pt-12 pb-32`}>
        <div className="mx-auto max-w-(--column)">{head}</div>
        {tsx ? <ComponentWorkbench draft={draft} room={room} /> : model === 'css' ? <StyleWorkbench draft={draft} room={room} /> : <PageBody draft={draft} room={room} slides={model === 'slides'} />}
        {model === 'slides' && <Showing draft={draft} body={room?.ready ? room.value : data.slots.main ?? ''} />}
        <div className="mx-auto max-w-(--column)">
          {model === 'markdown' && <StartAs draft={draft} room={room} body={room?.ready ? room.value : data.slots.main ?? ''} />}
          {foot}
        </div>
      </article>
    </div>
  )
}

/** The show, while the address asks for it; in a peek the address is another page's. */
function Showing({ draft, body }: { draft: Draft, body: string }) {
  const properties = useOwnProperties(draft)
  const [params] = useSearchParams()
  const show = params.get(SHOW_PARAM)
  const peek = useInPeek()
  return show === null || peek ? null : <SlideShow md={body} pageId={draft.data!.page.id} properties={properties} presenter={show === 'presenter'} />
}

/**
 * A fresh page from the sidebar's + is always a plain page; until it gets a body or children it can still
 * become a collection. Hidden as soon as anything is typed (the server re-checks the page's whole history).
 */
function StartAs({ draft, room, body }: { draft: Draft, room: PageRoom | null, body: string }) {
  const data = draft.data!
  const hasKids = (useChildren(data.page.id)?.ids.length ?? 0) > 0
  const [error, setError] = useState('')
  const { css } = useInstance()
  const [convert, busy] = useOnce(async () => {
    try {
      await api(`/api/pages/${data.page.id}/convert`, { body: {} })
      await draft.reload()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  })
  // The model is saved before the template goes into the body: the owner's body write then counts as approved. A canvas starts empty.
  const [become, busyModel] = useOnce(async (model: 'tsx' | 'css' | 'canvas' | 'slides') => {
    try {
      draft.update('props', { ...(draft.draft.props ?? data.slots.props ?? {}), [SYS.contentModel]: model })
      await draft.save()
      if (model !== 'canvas' && model !== 'slides' && room?.ready && room.canWrite && !room.value.trim()) room.text.insert(0, model === 'tsx' ? COMPONENT_TEMPLATE : CSS_TEMPLATE)
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  })
  // The server converts pages, and puts the template of a component or style page in.
  const unsent = !!useUnsent(data.page.id), later = unsent ? '提交到服务器之后才能使用' : undefined
  const editable = data.access >= 2 && data.page.kind === 'page'
  if ((!data.convertible && !editable) || body.trim() || hasKids) return null
  return (
    <div className="mt-6 flex flex-wrap items-center gap-2 text-[13px] text-muted">
      <span>开始使用</span>
      {data.convertible && (
        <button disabled={busy || unsent} title={later} onClick={() => void convert()}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-line text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-50">
          <Table2 size={13} /> 转换为集合
        </button>
      )}
      {editable && room?.ready && (
        <button disabled={busyModel} onClick={() => void become('canvas')}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-line text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-50">
          <Workflow size={13} /> 创建白板
        </button>
      )}
      {editable && (
        <button disabled={busyModel} onClick={() => void become('slides')}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-line text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-50">
          <Presentation size={13} /> 创建幻灯片
        </button>
      )}
      {editable && room?.ready && (
        <button disabled={busyModel || unsent} title={later} onClick={() => void become('tsx')}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-line text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-50">
          <Code2 size={13} /> 创建 React 组件
        </button>
      )}
      {editable && room?.ready && css && (
        <button disabled={busyModel || unsent} title={later} onClick={() => void become('css')}
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border border-line text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-50">
          <Paintbrush size={13} /> 创建样式页
        </button>
      )}
      {error && <span className="text-danger">{error}</span>}
    </div>
  )
}

/** Children shown at first, few enough to keep what is below them near, and added by each 「显示更多」. */
const FEW_CHILDREN = 20, MORE_CHILDREN = 100

function ChildPages({ pageId }: { pageId: string }) {
  const navigate = useNavigate()
  const list = useChildren(pageId)
  const loaded = list?.nodes ?? []
  const [shown, setShown] = useState(FEW_CHILDREN)
  const kids = loaded.slice(0, shown)
  const more = () => {
    setShown(shown + MORE_CHILDREN)
    if (shown + MORE_CHILDREN > loaded.length) void loadMore(pageId)
  }
  const [add, busy] = useOnce(async (kind: 'page' | 'collection') => {
    navigate(`/p/${createPageOptimistic(pageId, kind)}`)
  })
  return (
    <section className="mt-16 border-t border-line pt-6">
      <div className="flex items-center gap-2 mb-2 text-xs text-muted uppercase tracking-wider">
        <span>子页面</span>
        <button disabled={busy} onClick={() => void add('page')} className="disabled:opacity-50 inline-flex items-center gap-0.5 normal-case tracking-normal hover:text-ink"><Plus size={12} /> 页面</button>
        <button disabled={busy} onClick={() => void add('collection')} className="disabled:opacity-50 inline-flex items-center gap-0.5 normal-case tracking-normal hover:text-ink"><Plus size={12} /> 集合</button>
      </div>
      {kids.length > 0 && (
        <ul className="grid grid-cols-2 gap-x-6">
          {kids.map(k => (
            <li key={k.id}>
              <Link to={`/p/${k.id}`} className="flex items-center gap-2 py-1 text-[14px] text-ink-soft hover:text-ink">
                <NodeIcon node={{ ...k, bodyLen: undefined }} />
                <span className="min-w-0 flex"><span className="truncate">{k.title || '未命名'}</span><ModelSuffix node={k} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(loaded.length > shown || list?.next) && <button onClick={more} className="mt-1 text-[13px] text-muted hover:text-ink">显示更多子页面</button>}
    </section>
  )
}

interface BacklinkData {
  links: { id: string, title: string }[]
  relations: { collectionId: string, collectionTitle: string, propertyName: string, pages: { id: string, title: string }[] }[]
}

function Backlinks({ pageId }: { pageId: string }) {
  const [data, setData] = useState<BacklinkData | null>(null)
  const pageLink = usePageLink()
  // Below everything else on the page: read once the reader gets near it. The body needs a moment to take its height first.
  const end = useRef<HTMLDivElement>(null)
  const near = useNear(end, 500)
  useEffect(() => { if (near) api<BacklinkData>(`/api/pages/${pageId}/backlinks`).then(setData).catch(() => {}) }, [near, pageId])
  if (!data) return <div ref={end} />
  if (!data.links.length && !data.relations.length) return null
  return (
    <section className="mt-12 border-t border-line pt-6 space-y-5">
      {data.relations.map(r => (
        <div key={r.collectionId + r.propertyName}>
          <div className="text-xs text-muted mb-1.5">被「{r.collectionTitle}」的「{r.propertyName}」引用</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {r.pages.map(p => <Link key={p.id} {...pageLink(p.id)} className="text-[14px] text-ink-soft hover:text-accent">{p.title || '未命名'}</Link>)}
          </div>
        </div>
      ))}
      {data.links.length > 0 && (
        <div>
          <div className="text-xs text-muted mb-1.5">反向链接</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {data.links.map(p => <Link key={p.id} {...pageLink(p.id)} className="text-[14px] text-ink-soft hover:text-accent">{p.title || '未命名'}</Link>)}
          </div>
        </div>
      )}
      <Link to={`/p/${pageId}/graph`} className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink"><Waypoints size={13} /> 关系图</Link>
    </section>
  )
}
