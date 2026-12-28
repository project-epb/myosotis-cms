import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { FileText, Search } from 'lucide-react'
import type { CopyPlan } from '@/shared/copy'
import { copyPages, planCopy } from '../copy'
import { currentWorkspace, refreshTree, useCurrentWorkspace, useTreeLoaded, useWorkspaces } from '../store'
import { api, type PageData } from '../api'
import { PagePicker } from './PagePicker'
import { Button, Spinner } from './primitives'

const message = (e: unknown) => e instanceof Error ? e.message : String(e)

function usePlan(id: string) {
  const [plan, setPlan] = useState<CopyPlan | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setPlan(null); setError('')
    planCopy(id).then(p => { if (live) setPlan(p) }, e => { if (live) setError(message(e)) })
    return () => { live = false }
  }, [id])
  return { plan, error }
}

/** Pages the group refers to and does not bring along. */
function Outside({ pages, children }: { pages: CopyPlan['outside'], children: string }) {
  if (!pages.length) return null
  const known = pages.filter(p => p.title !== null), hidden = pages.length - known.length
  return (
    <details className="rounded-lg bg-sunken px-3 py-2">
      <summary className="cursor-pointer text-ink-soft">{children.replace('%', String(pages.length))}</summary>
      <ul className="mt-1.5 max-h-40 overflow-y-auto scroll-thin space-y-1">
        {known.map(p => <li key={p.id}><a href={`/p/${p.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-accent"><FileText size={13} className="shrink-0 text-muted" />{p.title || '未命名'}</a></li>)}
        {hidden > 0 && <li className="text-muted">还有 {hidden} 个你看不到的页面</li>}
      </ul>
    </details>
  )
}

const size = (plan: CopyPlan) => plan.pages.length > 1 ? `这个页面和它的 ${plan.pages.length - 1} 个子页面` : '这个页面'

/** Chooses where a page is copied to, and copies it with everything below it. */
export function CopyPanel({ id, onBusy, onDone }: { id: string, onBusy?: (busy: boolean) => void, onDone?: () => void }) {
  const { plan, error: failed } = usePlan(id)
  const spaces = useWorkspaces(), here = useCurrentWorkspace()?.id
  const [chosen, setChosen] = useState<string | null>(null)
  const [parent, setParent] = useState<{ id: string, title: string } | null>(null)
  const [picking, setPicking] = useState(false)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const workspace = chosen ?? here ?? ''
  const target = spaces.find(w => w.id === workspace)
  // Guests have no top level of their own: they copy into a page they may edit.
  const top = target && target.role !== 'guest'

  const pick = async (page: string) => {
    setPicking(false)
    try { setParent({ id: page, title: (await api<PageData>(`/api/pages/${page}`)).page.title }) } catch (e) { setError(message(e)) }
  }
  const run = async () => {
    onBusy?.(true); setError(''); setStep('正在复制…')
    try {
      const root = await copyPages(id, { parentId: parent?.id ?? null, workspaceId: workspace }, (done, of) => setStep(of > 20 ? `正在复制 ${done}/${of}` : '正在复制…'))
      // Another workspace's tree is read when its page opens.
      if (workspace === currentWorkspace()) await refreshTree()
      onDone?.()
      navigate(`/p/${root}`)
    } catch (e) { setError(message(e)); setStep('') } finally { onBusy?.(false) }
  }

  if (failed) return <p className="text-sm text-danger">{failed}</p>
  if (!plan) return <p className="flex items-center gap-2 text-sm text-ink-soft"><Spinner /> 正在清点页面…</p>
  const away = workspace !== plan.root.workspaceId
  return (
    <div className="space-y-3 text-sm">
      <p className="text-ink-soft">将复制{size(plan)}。副本是独立的，之后和原页面互不影响。</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted shrink-0">复制到</span>
        {spaces.length > 1 && (
          <select aria-label="工作区" value={workspace} disabled={!!step} onChange={e => { setChosen(e.target.value); setParent(null) }} className="h-7 max-w-48 rounded-md border border-line bg-surface px-2 text-[13px]">
            {spaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        <Button size="sm" variant="outline" disabled={!!step} onClick={() => setPicking(true)}><Search size={13} /> {parent ? parent.title || '未命名' : top ? '工作区顶层' : '选择页面…'}</Button>
        {parent && top && <Button size="sm" disabled={!!step} onClick={() => setParent(null)}>改为顶层</Button>}
      </div>
      {plan.skipped > 0 && <p className="text-muted">{plan.own ? `有 ${plan.skipped} 个子页面你看不到，不会被复制。` : `有 ${plan.skipped} 个子页面作者不允许复制，已略过。`}</p>}
      {away && plan.components > 0 && !plan.own && <p className="text-muted">其中 {plan.components} 个 React 组件来自别的工作区，要先通过审核才会运行。</p>}
      {away && <Outside pages={plan.outside}>{'它引用了 % 个没有一起复制的页面，这些引用在新工作区里会失效'}</Outside>}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex justify-end">
        <Button variant="solid" disabled={!!step || (!parent && !top)} onClick={() => void run()}>{step ? <><Spinner /> {step}</> : '复制'}</Button>
      </div>
      <PagePicker open={picking} onClose={() => setPicking(false)} onPick={p => void pick(p)} workspace={workspace} title="复制到哪个页面下" placeholder="搜索页面…"
        filter={n => plan.root.kind !== 'collection' || n.kind !== 'collection'} />
    </div>
  )
}

/** Packs a page and everything below it into a zip. */
export function ExportPanel({ id, onBusy, onDone }: { id: string, onBusy?: (busy: boolean) => void, onDone?: () => void }) {
  const { plan, error: failed } = usePlan(id)
  const [step, setStep] = useState('')
  const [error, setError] = useState('')
  const run = async () => {
    onBusy?.(true); setError(''); setStep('正在打包…')
    try {
      // Loaded on demand: only an export needs to pack a zip.
      const { exportZip } = await import('../export')
      const url = URL.createObjectURL(await exportZip(plan!, (what, done, of) => setStep(what === 'pages' ? `读取页面 ${done}/${of}` : `下载文件 ${done}/${of}`)))
      const a = document.createElement('a')
      a.href = url
      a.download = `${plan!.root.title.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名'}.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      onDone?.()
    } catch (e) { setError(message(e)) } finally { setStep(''); onBusy?.(false) }
  }
  if (failed) return <p className="text-sm text-danger">{failed}</p>
  if (!plan) return <p className="flex items-center gap-2 text-sm text-ink-soft"><Spinner /> 正在清点页面…</p>
  return (
    <div className="space-y-3 text-sm">
      <p className="text-ink-soft">把{size(plan)}连同图片和附件打包成 zip，可以自己留底，也可以在另一个 Myosotis 的「设置 → 导入」里导入。</p>
      <p className="text-muted">只有现在的内容，没有历史版本、访问权限和分享链接。</p>
      {plan.skipped > 0 && <p className="text-muted">有 {plan.skipped} 个子页面你看不到，不会被导出。</p>}
      <Outside pages={plan.outside}>{'它引用了 % 个不在包里的页面，导入到别处后这些引用会失效'}</Outside>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="flex justify-end"><Button variant="solid" disabled={!!step} onClick={() => void run()}>{step ? <><Spinner /> {step}</> : '导出'}</Button></div>
    </div>
  )
}

/** `/copy/<page>`: where 「复制到我的工作区」 on a public page leads. */
export function CopyPage() {
  const { id } = useParams()
  const loaded = useTreeLoaded()
  const [title, setTitle] = useState<string | null>(null)
  useEffect(() => { planCopy(id!).then(p => setTitle(p.root.title), () => {}) }, [id])
  return (
    <div className="max-w-xl mx-auto px-5 sm:px-10 pt-14 sm:pt-20 pb-24">
      <div className="text-[13px] text-muted mb-1">复制到我的工作区</div>
      <h1 className="font-serif text-2xl font-semibold tracking-wide mb-5">{title === null ? '…' : title || '未命名'}</h1>
      {loaded && <CopyPanel id={id!} />}
    </div>
  )
}
