import { useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { CloudOff, TriangleAlert } from 'lucide-react'
import { api, ApiError, type PageData } from '../api'
import { hasUnsavedFields, readDraft } from '../draft'
import { discardUnsent, markOf, newPage, newPages, placeUnsent, useMark, useNewPages, useUnsent, type Mark } from '../newPages'
import { isUnsent, lostProperties, unsentBelow, type NewPage } from '../newPageRules'
import { cachedPage, fetchPage, staleAll } from '../pageCache'
import { bodyTypedHere } from '../room'
import { loginPath } from '../signInPath'
import { childrenOf, currentWorkspace, deletedHere, moveHere, nodeOf, useCurrentWorkspace, useTreeVersion } from '../store'
import { NodeIcon, ModelSuffix } from './doc/PageMedia'
import { PagePicker } from './PagePicker'
import { PEEK_PARAM } from './peek'
import { Button, Modal, Spinner, cx } from './primitives'
import { WARN } from './StatusIcon'
import { SYS, type CollectionSchema } from '@/shared/model'

// What a person sees of pages the server does not have yet (newPages.ts), and what they can do about them.

export const MARK_TEXT = {
  waiting: '这个页面还没有提交到服务器，内容已保存在本机，联网后会自动重试。',
  'sign-in': '登录已过期，请重新登录。这个页面还没有提交到服务器，内容已保存在本机，登录后会自动提交。',
  local: '这个页面没有提交成功，只存在这个浏览器里。',
} satisfies Record<NonNullable<Mark>, string>

export const markIcon = (mark: NonNullable<Mark>, size: number) => mark === 'local'
  ? <TriangleAlert size={size} className="text-danger" />
  : <CloudOff size={size} style={{ color: WARN }} />

/** Beside a page's name in the sidebar. */
export function PageMark({ id, className }: { id: string, className?: string }) {
  const mark = useMark(id)
  if (!mark) return null
  return <span role="img" aria-label={mark === 'local' ? '仅本地' : '等待提交'} title={MARK_TEXT[mark]} className={cx('shrink-0 inline-flex', className)}>{markIcon(mark, 13)}</span>
}

const titleOf = (id: string) => nodeOf(id)?.title || '未命名'

// ---- the sidebar's group ----

/** Pages the server refused, whatever workspace they were made in, above everything else. */
export function LocalPages() {
  const local = useNewPages().filter(r => r.state === 'local')
  if (!local.length) return null
  return (
    <section aria-labelledby="local-pages" className="shrink-0 mb-2 rounded-md border border-danger/40 bg-danger/5 p-1">
      <h2 id="local-pages" className="flex items-center gap-1.5 px-1.5 pt-1 pb-1 text-xs font-medium text-danger"><TriangleAlert size={13} className="shrink-0" /> 仅本地</h2>
      <ul>{local.map(r => <LocalItem key={r.id} id={r.id} depth={0} />)}</ul>
    </section>
  )
}
function LocalItem({ id, depth }: { id: string, depth: number }) {
  useTreeVersion()
  const { pathname } = useLocation()
  const node = nodeOf(id)
  if (!node) return null
  return (
    <li>
      <Link to={`/p/${id}`} style={{ paddingLeft: 6 + depth * 14 }}
        className={cx('flex items-center h-7 pointer-coarse:h-9 rounded pr-1.5 text-[13.5px]', pathname === `/p/${id}` ? 'bg-danger/15 text-ink' : 'text-ink-soft hover:bg-danger/10')}>
        <NodeIcon node={node} className="mr-1.5" />
        <span className="flex-1 min-w-0 flex"><span className={cx('truncate', !node.title && 'text-muted')}>{node.title || '未命名'}</span><ModelSuffix node={node} /></span>
        {depth > 0 && <PageMark id={id} />}
      </Link>
      {!!childrenOf(id)?.nodes.length && <ul>{childrenOf(id)!.nodes.map(n => <LocalItem key={n.id} id={n.id} depth={depth + 1} />)}</ul>}
    </li>
  )
}

// ---- on the page ----

/** On top of a page the server refused: why, and the ways out. */
export function LocalBanner({ id }: { id: string }) {
  const r = useUnsent(id), ws = useCurrentWorkspace()
  if (r?.state !== 'local') return null
  return (
    <div role="alert" className="mx-4 lg:mx-auto max-w-3xl mt-4 rounded-lg border border-danger/50 bg-danger/10 px-4 py-3 text-sm">
      <div className="flex items-center gap-1.5 font-medium text-danger mb-1"><TriangleAlert size={15} className="shrink-0" /> 仅本地：{r.reason}</div>
      <div className="text-ink-soft mb-3">这个页面没有提交成功，只存在这个浏览器里。清除浏览器数据或退出登录后会丢失，请尽快为它选择新的位置。</div>
      <div className="flex flex-wrap gap-2">
        {ws && ws.role !== 'guest' && <Button size="sm" variant="solid" onClick={() => askPlace(id, null)} title={`放到「${ws.name}」的顶层`}>放到顶层</Button>}
        <Button size="sm" variant="outline" onClick={() => pickPlace(id)}>选择位置…</Button>
        <Button size="sm" variant="outline" onClick={() => askExport(id)}>导出</Button>
        <Button size="sm" variant="danger" onClick={() => askDiscard(id)}>丢弃</Button>
      </div>
    </div>
  )
}

/** Members of a collection that its views, which come from the server, do not have yet. */
export function UnsentMembers({ pages }: { pages: NewPage[] }) {
  const late = pages.filter(r => markOf(r.id))
  if (!late.length) return null
  return (
    <section className="my-3 rounded-lg border border-line px-3 py-2" style={{ borderColor: `color-mix(in srgb, ${WARN} 45%, transparent)` }}>
      <h2 className="text-xs text-muted mb-1">还没有提交到服务器，暂时不在下面的视图里</h2>
      <ul>
        {late.map(r => (
          <li key={r.id}>
            <Link to={`/p/${r.id}`} className="flex items-center gap-2 py-1 text-[14px] text-ink-soft hover:text-ink">
              <PageMark id={r.id} /><span className="truncate">{titleOf(r.id)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Instead of a component or style page, which can only open once the server has put its template in. */
export function NotYetOpen({ id }: { id: string }) {
  const mark = useMark(id)
  if (!mark) return null
  return (
    <>
      <LocalBanner id={id} />
      {mark !== 'local' && (
        <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-12 sm:pt-24 flex items-start gap-2 text-ink-soft">
          <span className="mt-1 shrink-0">{markIcon(mark, 16)}</span>
          <p>这个页面还没有提交到服务器，提交之后才能打开。{mark === 'sign-in' ? <>登录已过期，请<Link to={loginPath()} className="text-accent hover:underline">重新登录</Link>。</> : '联网后会自动重试。'}</p>
        </div>
      )}
    </>
  )
}

// ---- moving, exporting, throwing away ----

type Request = { type: 'pick' | 'export' | 'discard', id: string } | { type: 'place', id: string, parentId: string | null }
let ask: (r: Request) => void = () => {}
export const pickPlace = (id: string) => ask({ type: 'pick', id })
/** Puts an unsent page under `parentId` in the current workspace, after saying what it would lose there. */
export const askPlace = (id: string, parentId: string | null) => ask({ type: 'place', id, parentId })
export const askExport = (id: string) => ask({ type: 'export', id })
/** Throws an unsent page away, after asking unless there is nothing in it. */
export const askDiscard = (id: string) => ask({ type: 'discard', id })

type Dialog = { type: 'pick' | 'export', id: string } | { type: 'lose', id: string, names: string[], go: () => Promise<void> } | { type: 'discard', id: string, below: number } | { type: 'note', id: string, text: string }

/** What a page brings along that depends on its collection. */
async function valuesOf(id: string) {
  const r = newPage(id)!, above = r.collection && newPage(r.collection.id)
  const schema = isUnsent(above) ? (await readDraft(above.id))?.slots.schema : r.collection?.schema
  const props = { ...r.properties, ...(await readDraft(id))?.slots.props }
  return { props, name: (key: string) => schema?.properties.find(p => p.id === key)?.name || '未命名属性' }
}
/** The collection a page would become a member of; undefined where `parentId` is not one. Fails when it cannot be known. */
async function collectionAt(parentId: string | null): Promise<NewPage['collection']> {
  if (!parentId) return
  const own = newPage(parentId)
  if (isUnsent(own)) {
    if (own.kind !== 'collection') return
    return { id: parentId, title: titleOf(parentId), schema: (await readDraft(parentId))?.slots.schema ?? { properties: [] } }
  }
  if (nodeOf(parentId)?.kind === 'page') return
  const { page, slots }: PageData = await fetchPage(parentId).catch(e => { const held = cachedPage(parentId); if (held) return held.data; throw e })
  return page.kind === 'collection' ? { id: parentId, title: page.title, schema: (slots.schema as CollectionSchema | undefined) ?? { properties: [] } } : undefined
}

/** Mounted once: the page may be on its way out of whatever asked. */
export function NewPageDialogs() {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => { if (!busy) setDialog(null) }
  const run = async (fn: () => Promise<unknown>, failed: string) => {
    setBusy(true); setError('')
    try { await fn(); setDialog(null) } catch (e) { setError(e instanceof ApiError ? e.message : failed) } finally { setBusy(false) }
  }

  const place = async (id: string, parentId: string | null) => {
    if (!isUnsent(newPage(id))) { await moveHere(id, { parentId }); staleAll(); return }
    const collection = await collectionAt(parentId)
    const { props, name } = await valuesOf(id), lost = lostProperties(props, collection?.schema ?? null)
    const go = async () => {
      const workspaceId = (parentId ? nodeOf(parentId)?.workspaceId : undefined) ?? currentWorkspace()!
      if (await placeUnsent(id, { parentId, workspaceId, collection })) return
      await moveHere(id, { parentId })
      staleAll()
    }
    if (lost.length) setDialog({ type: 'lose', id, names: lost.map(name), go })
    else await go()
  }

  const discard = async (id: string, blank: boolean) => {
    // Read before the tree forgets who was under whom.
    const from = nodeOf(id)?.parentId ?? null
    const gone = (at: string | null | undefined) => { for (; at; at = nodeOf(at)?.parentId) if (at === id) return true; return false }
    const params = new URLSearchParams(search), wasLocal = newPage(id)?.state === 'local'
    // First, as an open editor writes down what is in it.
    if (gone(/^\/p\/([^/]+)/.exec(pathname)?.[1])) navigate(from && !wasLocal && nodeOf(from) ? `/p/${from}` : '/')
    else if (gone(params.get(PEEK_PARAM))) { params.delete(PEEK_PARAM); navigate({ pathname, search: params.toString() }, { replace: true }) }
    if (await discardUnsent(id)) return
    // Created a moment ago.
    const remove = async (query: string) => (await api<{ deleted: string[] }>(`/api/pages/${id}${query}`, { method: 'DELETE' })).deleted
    let deleted = blank ? await remove('?if=blank') : []
    if (!deleted.length) deleted = await remove('')
    deletedHere(id, from, deleted.length - 1)
  }
  const askToDiscard = async (id: string) => {
    const r = newPage(id)
    if (!r) return
    const below = unsentBelow(newPages(), id).length
    if (!r.title && !below && !await hasUnsavedFields(id) && !await bodyTypedHere(r.userId, id)) return discard(id, true)
    setDialog({ type: 'discard', id, below })
  }

  const handle = (r: Request) => {
    setError('')
    const failed = (text: string) => (e: unknown) => setDialog({ type: 'note', id: r.id, text: e instanceof ApiError ? e.message : text })
    if (r.type === 'place') void place(r.id, r.parentId).catch(failed('现在连不上服务器，不知道那里有哪些属性。联网后再移动，内容都还在。'))
    else if (r.type === 'discard') void askToDiscard(r.id).catch(failed('没能丢弃，请稍后再试。'))
    else setDialog({ type: r.type, id: r.id })
  }
  useEffect(() => { ask = handle })

  const title = dialog ? `「${titleOf(dialog.id)}」` : ''
  const isCollection = dialog && newPage(dialog.id)?.kind === 'collection'
  const inside = new Set(dialog ? [dialog.id, ...unsentBelow(newPages(), dialog.id).map(b => b.id)] : [])
  const buttons = (label: ReactNode, act: () => void, danger = false) => (
    <div className="px-5 pb-4 flex justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
      <Button variant="solid" className={danger ? 'bg-danger' : undefined} disabled={busy} onClick={act}>{busy && <Spinner />} {label}</Button>
    </div>
  )
  return (
    <>
      <PagePicker open={dialog?.type === 'pick'} onClose={close} title={`移动${title}到…`} placeholder="搜索目标页面…"
        filter={n => !inside.has(n.id) && newPage(n.id)?.state !== 'local' && !(isCollection && n.kind === 'collection')}
        onPick={parentId => { const { id } = dialog!; setDialog(null); askPlace(id, parentId) }} />
      <Modal open={dialog?.type === 'export'} onClose={close} title={`导出${title}`}>
        {dialog?.type === 'export' && <ExportUnsent id={dialog.id} onDone={close} />}
      </Modal>
      <Modal open={dialog?.type === 'lose'} onClose={close} title={`移动${title}？`}>
        {dialog?.type === 'lose' && (
          <>
            <div className="px-5 pb-4 text-sm text-ink-soft">新的位置没有这些属性，页面上填的内容会丢失：{dialog.names.map(n => `「${n}」`).join('')}。标题和正文不受影响。</div>
            {error && <div role="alert" className="px-5 pb-4 text-sm text-danger">{error}</div>}
            {buttons('移动', () => void run(dialog.go, '移动失败，请稍后再试。'))}
          </>
        )}
      </Modal>
      <Modal open={dialog?.type === 'discard'} onClose={close} title={`丢弃${title}？`}>
        {dialog?.type === 'discard' && (
          <>
            <div className="px-5 pb-4 text-sm text-ink-soft">它还没有提交到服务器，丢弃后不能恢复。{dialog.below > 0 && `下面的 ${dialog.below} 个页面会一起丢弃。`}</div>
            {error && <div role="alert" className="px-5 pb-4 text-sm text-danger">{error}</div>}
            {buttons('丢弃', () => void run(() => discard(dialog.id, false), '没能丢弃，请稍后再试。'), true)}
          </>
        )}
      </Modal>
      <Modal open={dialog?.type === 'note'} onClose={close} title={title}>
        {dialog?.type === 'note' && <div role="alert" className="px-5 pb-5 text-sm text-ink-soft">{dialog.text}</div>}
      </Modal>
    </>
  )
}

function ExportUnsent({ id, onDone }: { id: string, onDone: () => void }) {
  const below = unsentBelow(newPages(), id).length, member = !!newPage(id)?.collection
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const run = async () => {
    setBusy(true); setMessage('')
    try {
      const { exportUnsent, zipName } = await import('../export')
      const { blob, missing } = await exportUnsent([newPage(id)!, ...unsentBelow(newPages(), id)])
      const url = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), { href: url, download: zipName(titleOf(id), id) }).click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      if (missing) setMessage(`已导出，但有 ${missing} 个图片或附件没能下载，不在包里。联网后可以再导出一次。`)
      else onDone()
    } catch { setMessage('导出失败，请再试一次。') } finally { setBusy(false) }
  }
  return (
    <div className="px-5 pb-4 space-y-3 text-sm">
      <p className="text-ink-soft">把这个页面{below > 0 && `和下面还没提交的 ${below} 个页面`}打包成 zip，可以自己留底，也可以在「设置 → 导入」里导入。</p>
      {member && <p className="text-muted">包里有标题和正文，没有它在集合里填的属性。</p>}
      {message && <p role="alert" className="text-danger">{message}</p>}
      <div className="flex justify-end"><Button variant="solid" disabled={busy} onClick={() => void run()}>{busy && <Spinner />} 导出</Button></div>
    </div>
  )
}
