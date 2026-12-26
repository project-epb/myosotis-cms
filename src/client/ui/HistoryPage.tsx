import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { diffLines } from 'diff'
import { ArrowLeft, RotateCcw, UnfoldVertical } from 'lucide-react'
import { api, type PageData } from '../api'
import { refreshTree } from '../store'
import { PROP_TYPE_LABEL, SYS, type CollectionSchema, type Props, type SlotRole, type SlotsPayload } from '@/shared/model'
import { botNameOf } from '@/shared/log'
import { Button, Modal, BotBadge, formatTime, cx } from './primitives'

interface Rev { id: string, parentRevId: string | null, userId: string, comment: string, source: string, createdAt: number, updatedAt: number }
interface RevData { rev: Rev, shas: Record<string, string>, slots: SlotsPayload }

const ROLE_LABEL: Record<SlotRole, string> = { main: '正文', props: '属性', schema: '属性定义', views: '视图' }

export function HistoryPage() {
  const { id } = useParams()
  // A link from the recent changes opens on its revision.
  const wanted = useSearchParams()[0].get('rev')
  const navigate = useNavigate()
  const [revs, setRevs] = useState<Rev[] | null>(null)
  const [page, setPage] = useState<PageData | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [a, setA] = useState<RevData | null>(null)
  const [b, setB] = useState<RevData | null>(null)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    void api<Rev[]>(`/api/pages/${id}/revisions`).then(r => { setRevs(r); setSelected((r.find(x => x.id === wanted) ?? r[0])?.id ?? null) })
    void api<PageData>(`/api/pages/${id}`).then(setPage)
  }, [id, wanted])

  useEffect(() => {
    if (!selected || !revs) return
    const idx = revs.findIndex(r => r.id === selected)
    const prev = revs[idx + 1]
    void api<RevData>(`/api/revisions/${selected}`).then(setB)
    if (prev) void api<RevData>(`/api/revisions/${prev.id}`).then(setA)
    else setA(null)
  }, [selected, revs])

  const schema = page?.collection?.schema ?? null
  const rollback = async () => {
    setConfirm(false)
    await api(`/api/pages/${id}/rollback`, { body: { revId: selected } })
    await refreshTree()
    navigate(`/p/${id}`)
  }

  return (
    <div className="min-h-full">
      <div className="sticky top-(--myo-top,0px) z-20 h-12 flex items-center gap-2 px-4 pl-12 bg-paper/85 backdrop-blur">
        <Link to={`/p/${id}`} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} /> {page?.page.title || '未命名'}</Link>
        <span className="text-[13px] text-ink-soft">· 历史版本</span>
      </div>
      <div className="flex max-md:flex-col gap-4 md:gap-8 max-w-6xl mx-auto px-4 sm:px-10 pt-4 sm:pt-8 pb-24">
        <ul className="md:w-64 shrink-0 space-y-0.5 max-md:max-h-[35dvh] max-md:overflow-y-auto max-md:border-b max-md:border-line max-md:pb-2">
          {revs?.map((r, i) => {
            const bot = botNameOf(r.source)
            return (
            <li key={r.id}>
              <button onClick={() => setSelected(r.id)} className={cx('w-full text-left rounded-md px-3 py-2', selected === r.id ? 'bg-accent-soft' : 'hover:bg-sunken')}>
                <div className="text-[13px] tabular-nums">{formatTime(r.updatedAt)}{i === 0 && <span className="ml-2 text-[11px] text-accent">当前</span>}</div>
                <div className="text-xs text-muted truncate">{bot !== null && <BotBadge name={bot} className="mr-1" />}{r.comment || '编辑'}{r.updatedAt - r.createdAt > 60000 ? ` · 合并了 ${Math.round((r.updatedAt - r.createdAt) / 60000)} 分钟内的编辑` : ''}</div>
              </button>
            </li>
            )
          })}
        </ul>
        <div className="flex-1 min-w-0">
          {b && (
            <>
              <div className="flex items-center gap-3 mb-4">
                <div className="text-sm text-ink-soft">{a ? `与上一版本（${formatTime(a.rev.updatedAt)}）对比` : '这是最早的版本'}</div>
                {revs && selected !== revs[0]?.id && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setConfirm(true)}><RotateCcw size={13} /> 回滚到这个版本</Button>}
              </div>
              {(['props', 'main', 'schema', 'views'] as SlotRole[]).filter(role => b.slots[role] !== undefined).map(role => (
                <SlotDiff key={`${role}:${a?.rev.id}:${b.rev.id}`} role={role} before={a?.slots[role]} after={b.slots[role]} schema={role === 'props' ? schema : null} same={a?.shas[role] === b.shas[role]} />
              ))}
            </>
          )}
        </div>
      </div>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="回滚到这个版本？">
        <div className="px-5 pb-4 text-sm text-ink-soft">正文和属性会一起恢复。回滚本身会生成一个新版本，当前内容仍可在历史中找回。</div>
        <div className="px-5 pb-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirm(false)}>取消</Button>
          <Button variant="solid" onClick={() => void rollback()}>回滚</Button>
        </div>
      </Modal>
    </div>
  )
}

function propsToText(props: Props | undefined, schema: CollectionSchema | null): string {
  if (!props) return ''
  const name = (k: string) => k === SYS.title ? '标题' : k === SYS.slugs ? 'slug' : k === SYS.access ? '成员权限' : k === SYS.public ? '公开' : k === 'sys.visibility' ? '可见性（旧）' : k === SYS.description ? '摘要' : k === SYS.contentModel ? '内容类型' : k === SYS.canvas ? '白板设置' : schema?.properties.find(p => p.id === k)?.name ?? `（已删除属性 ${k}）`
  const fmt = (k: string, v: unknown) => {
    const def = schema?.properties.find(p => p.id === k)
    if (def?.type === 'select') return def.options?.find(o => o.id === v)?.name ?? String(v)
    if (def?.type === 'multi_select' && Array.isArray(v)) return v.map(x => def.options?.find(o => o.id === x)?.name ?? x).join('、')
    if (typeof v === 'object') return JSON.stringify(v)
    return String(v)
  }
  return Object.keys(props).sort().map(k => `${name(k)}${schema?.properties.find(p => p.id === k) ? `（${PROP_TYPE_LABEL[schema!.properties.find(p => p.id === k)!.type]}）` : ''}: ${fmt(k, props[k])}`).join('\n') + '\n'
}

// Unchanged lines kept around each change, as in git diff.
const CONTEXT = 3

function SlotDiff({ role, before, after, schema, same }: { role: SlotRole, before: unknown, after: unknown, schema: CollectionSchema | null, same: boolean }) {
  const toText = (v: unknown) => v === undefined ? '' : role === 'main' ? String(v) : role === 'props' ? propsToText(v as Props, schema) : JSON.stringify(v, null, 2)
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set())
  // Without its line break the last line would count as changed whenever something is added after it.
  const closed = (text: string) => !text || text.endsWith('\n') ? text : text + '\n'
  const parts = useMemo(() => diffLines(closed(toText(before)), closed(toText(after))), [before, after])
  return (
    <section className="mb-6">
      <div className="text-xs text-muted mb-1.5">{ROLE_LABEL[role]}{same && before !== undefined ? ' · 无变化' : ''}</div>
      {!(same && before !== undefined) && (
        <pre className="rounded-lg border border-line bg-surface text-[13px] leading-6 font-mono whitespace-pre-wrap break-words overflow-hidden">
          {parts.map((p, i) => {
            const lines = p.value.replace(/\n$/, '').split('\n')
            if (p.added || p.removed) return <Lines key={i} lines={lines} mark={p.added ? '+' : '−'} />
            // Context is kept only next to a change: none before the first one, none after the last.
            const head = i === 0 ? 0 : CONTEXT, tail = i === parts.length - 1 ? 0 : CONTEXT
            const hidden = lines.length - head - tail
            // One hidden line would take as much room as the fold's own row.
            if (hidden < 2 || shown.has(i)) return <Lines key={i} lines={lines} />
            return (
              <Fragment key={i}>
                <Lines lines={lines.slice(0, head)} />
                <button onClick={() => setShown(new Set([...shown, i]))} className="w-full flex items-center gap-1.5 px-3 py-0.5 bg-sunken font-sans text-xs text-muted hover:text-ink text-left">
                  <UnfoldVertical size={12} className="shrink-0" /> 展开 {hidden} 行未改动的内容
                </button>
                <Lines lines={lines.slice(lines.length - tail)} />
              </Fragment>
            )
          })}
        </pre>
      )}
    </section>
  )
}

function Lines({ lines, mark }: { lines: string[], mark?: '+' | '−' }) {
  return (
    <div className={cx('px-3', mark === '+' && 'bg-[#5f9361]/15', mark === '−' && 'bg-[#c25a4a]/15 line-through decoration-[#c25a4a]/40')}>
      {lines.map((line, i) => <div key={i}><span className="select-none text-muted mr-2">{mark ?? ' '}</span>{line || ' '}</div>)}
    </div>
  )
}
