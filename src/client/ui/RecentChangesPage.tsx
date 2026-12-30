import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ChevronRight } from 'lucide-react'
import { api } from '../api'
import { useCurrentWorkspace, wsApi } from '../store'
import { ACCESS_LABEL, type Access } from '@/shared/model'
import { botNameOf, type LogAction, type LogRow } from '@/shared/log'
import { NodeIcon } from './doc/PageMedia'
import { Button, BotBadge, cx, formatTime } from './primitives'
import { Bone, useLoading } from './skeletons'

const ACTION_LABEL: Record<LogAction, string> = { create: '新建', edit: '编辑', rollback: '回滚', move: '移动', delete: '删除', restore: '恢复', purge: '彻底删除', access: '改权限' }
const FILTERS = [['', '全部'], ['bot', '只看自动程序'], ['other', '隐藏自动程序']] as const

/** One page's changes on one day, newest first. */
interface Group { key: string, rows: LogRow[] }
interface Day { day: string, groups: Group[] }

function byDay(rows: LogRow[]): Day[] {
  const days: Day[] = []
  const groups = new Map<string, Group>()
  for (const r of rows) {
    const day = formatTime(r.at).slice(0, 10)
    if (days.at(-1)?.day !== day) days.push({ day, groups: [] })
    const key = `${day} ${r.pageId}`
    const group = groups.get(key)
    if (group) { group.rows.push(r); continue }
    const fresh = { key, rows: [r] }
    groups.set(key, fresh)
    days.at(-1)!.groups.push(fresh)
  }
  return days
}

/** Who did what to the workspace's pages, newest first (spec: 2026-12-24-recent-changes). */
export function RecentChangesPage() {
  const ws = useCurrentWorkspace()?.id
  const [params, setParams] = useSearchParams()
  const who = params.get('who') ?? ''
  const [rows, setRows] = useState<LogRow[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Answers to an earlier filter or workspace are dropped.
  const request = useRef(0)

  const load = async (before: string | null) => {
    const mine = ++request.current
    setBusy(true); setError('')
    try {
      const query = new URLSearchParams({ ...(who && { who }), ...(before && { before }) })
      const data = await api<{ rows: LogRow[], next: string | null }>(wsApi(`/changes?${query}`))
      if (mine !== request.current) return
      setRows(old => {
        if (!before || !old) return data.rows
        // A row edited since the first page was read moves up in the log and may come twice.
        const have = new Set(old.map(r => r.id))
        return [...old, ...data.rows.filter(r => !have.has(r.id))]
      })
      setNext(data.next)
    } catch (e) {
      if (mine === request.current) setError(e instanceof Error ? e.message : '加载失败')
    } finally {
      if (mine === request.current) setBusy(false)
    }
  }
  useEffect(() => {
    if (!ws) return
    setRows(null); setNext(null)
    void load(null)
    return () => { request.current++ }
  }, [ws, who])

  const days = useMemo(() => byDay(rows ?? []), [rows])
  const loading = useLoading(!rows && !error)
  return (
    <div className="max-w-4xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <h1 className="font-serif text-2xl font-semibold tracking-wide mr-auto">最近更改</h1>
        <div className="flex rounded-md bg-sunken p-0.5 text-[13px]">
          {FILTERS.map(([value, label]) => (
            <button key={value} aria-pressed={who === value} onClick={() => setParams(value ? { who: value } : {}, { replace: true })}
              className={cx('h-7 px-2.5 rounded', who === value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>{label}</button>
          ))}
        </div>
      </div>
      {loading.skeleton && <div className="space-y-4">{[0, 1, 2, 3, 4, 5].map(i => <Bone key={i} className="h-9" />)}</div>}
      <div className={loading.reveal}>
        {rows && !rows.length && <p className="text-sm text-muted">还没有更改。</p>}
        {days.map(d => (
          <section key={d.day} className="mb-7">
            <h2 className="px-2 pb-1.5 text-[13px] text-muted tabular-nums">{d.day}</h2>
            <ul className="border-t border-line">{d.groups.map(g => <GroupRow key={g.key} group={g} />)}</ul>
          </section>
        ))}
      </div>
      {error && <p className="text-sm text-danger mb-3">{error}</p>}
      {(next || error) && <Button variant="outline" disabled={busy} onClick={() => void load(rows ? next : null)}>{error ? '重试' : busy ? '加载中…' : '显示更早的'}</Button>}
    </div>
  )
}

function GroupRow({ group: { rows } }: { group: Group }) {
  const [open, setOpen] = useState(false)
  const first = rows[0]
  const many = rows.length > 1
  const title = first.title || '未命名'
  return (
    <li className="border-b border-line/60 px-2 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <NodeIcon node={{ kind: first.kind, icon: first.icon }} />
        {first.state === 'gone'
          ? <span className="truncate text-sm text-muted line-through">{title}</span>
          : <Link to={`/p/${first.pageId}`} className={cx('truncate text-sm hover:underline', first.state === 'trashed' && 'text-muted line-through')}>{title}</Link>}
        {first.path.length > 0 && <span className="ml-auto pl-3 truncate shrink-[3] text-xs text-muted max-sm:hidden">{first.path.map(p => p || '未命名').join(' / ')}</span>}
      </div>
      {many ? (
        <>
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted hover:text-ink text-left">
            <ChevronRight size={14} className={cx('transition-transform', open && 'rotate-90')} />
            <span className="tabular-nums">{[...new Set([clock(rows.at(-1)!.at), clock(first.at)])].join('–')}</span>
            <span>{rows.length} 次更改</span>
            <Delta n={rows.reduce((sum, r) => sum + (r.delta ?? 0), 0)} />
            {[...new Map(rows.map(r => [botNameOf(r.source) ?? `user:${r.user}`, r])).values()].map(r => <Author key={r.id} row={r} />)}
          </button>
          {open && <ul className="mt-1 ml-[7px] pl-3 border-l border-line space-y-1">{rows.map(r => <li key={r.id}><Change row={r} /></li>)}</ul>}
        </>
      ) : <div className="pl-[22px]"><Change row={first} /></div>}
    </li>
  )
}

function Change({ row }: { row: LogRow }) {
  const note = describe(row)
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
      <span className="tabular-nums">{clock(row.at)}</span>
      <span className="text-ink-soft">{ACTION_LABEL[row.action]}</span>
      <Delta n={row.delta ?? 0} />
      <Author row={row} />
      {note && <span className="min-w-0 break-words">{note}</span>}
      {row.revId && row.action !== 'create' && row.state === 'live' && <Link to={`/p/${row.pageId}/history?rev=${row.revId}`} className="text-accent hover:underline">看差异</Link>}
    </div>
  )
}

function Delta({ n }: { n: number }) {
  if (!n) return null
  return <span className={cx('tabular-nums', n > 0 ? 'text-[#5f9361]' : 'text-[#c25a4a]')}>{n > 0 ? `+${n}` : `−${-n}`}</span>
}

const clock = (ms: number) => formatTime(ms).slice(11)

function Author({ row }: { row: LogRow }) {
  const bot = botNameOf(row.source)
  return bot !== null ? <BotBadge name={bot} /> : <span>{row.user ?? '已注销的用户'}</span>
}

function describe(r: LogRow): string {
  const d = r.detail
  if (r.action === 'move' && d) {
    if (d.workspace) return d.workspace === 'in' ? '从其他工作区移入' : '移到其他工作区'
    const place = (id: string | null | undefined) => !id ? '顶层' : r.parents[id] === undefined ? '看不到的页面' : `「${r.parents[id] || '未命名'}」`
    return `从${place(d.from)}到${place(d.to)}`
  }
  if (r.action === 'access' && d) {
    if (d.share) return { create: '新建分享链接', change: '修改分享链接的范围', revoke: '撤销分享链接' }[d.share]
    const access = (a: Access | null) => a ? ACCESS_LABEL[a] : '继承上级'
    const pub = (p: boolean | null) => p === null ? '继承上级' : p ? '公开' : '不公开'
    return [d.access && `成员权限：${access(d.access[0])} → ${access(d.access[1])}`, d.public && `公开：${pub(d.public[0])} → ${pub(d.public[1])}`].filter(Boolean).join('；')
  }
  if (d?.pages && d.pages > 1) return `连同 ${d.pages - 1} 个子页面`
  // These comments only repeat the action, or name the revision by id.
  return r.action === 'create' || r.action === 'rollback' ? '' : r.comment
}
