import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { api } from '../../api'
import { wsApi } from '../../store'
import type { DayEdits, Editor, WorkspaceStats } from '@/shared/stats'
import { formatSize } from '../FileBrowser'
import { RowsSkeleton, useLoading } from '../skeletons'
import { BotBadge, cx } from '../primitives'

const num = (n: number) => n.toLocaleString('zh-CN')

/** What the current workspace takes up, how much is in it, and who has been editing (spec: 2026-12-26-workspace-stats). */
export function Stats() {
  const [stats, setStats] = useState<WorkspaceStats | null>(null)
  const [error, setError] = useState('')
  const load = useLoading(!stats && !error)
  useEffect(() => {
    api<WorkspaceStats>(wsApi(`/stats?offset=${new Date().getTimezoneOffset()}`)).then(setStats, e => setError(e instanceof Error ? e.message : '读取失败'))
  }, [])
  if (error) return <div className="rounded bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
  if (!stats) return load.skeleton ? <RowsSkeleton /> : null
  return (
    <section className={cx('space-y-10', load.reveal)}>
      <Storage stats={stats} />
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-5">
        <Figure label="页面" value={stats.pages} />
        <Figure label="集合" value={stats.collections} />
        <Figure label="公开页面" value={stats.publicPages} />
        <Figure label="正文字数" value={stats.characters} />
        <p className="col-span-full text-xs text-muted">集合也算在页面里，回收站里的不算。你打不开的页面也计入，所以可能比你在侧栏里看到的多。</p>
      </dl>
      <RecentEdits days={stats.days} />
      <Editors editors={stats.editors} total={stats.edits} />
    </section>
  )
}

function Storage({ stats: { storage: s, trashedPages } }: { stats: WorkspaceStats }) {
  const total = s.current + s.history + s.trash + s.images.bytes + s.otherFiles.bytes
  return (
    <div>
      <div className="text-[13px] text-muted">存储占用</div>
      <div className="mt-1 mb-4 text-4xl font-semibold">{formatSize(total)}</div>
      <ul className="divide-y divide-line border-y border-line">
        <Part label="正文与属性" note="页面现在的内容" bytes={s.current} />
        <Part label="历史版本" note="只有旧版本还在用的内容" bytes={s.history} />
        <Part label="回收站" note={trashedPages ? `${num(trashedPages)} 个页面，彻底删除后释放` : '没有页面'} bytes={s.trash} />
        <Part label="图片" note={`${num(s.images.count)} 个`} bytes={s.images.bytes} />
        <Part label="其他文件" note={`${num(s.otherFiles.count)} 个`} bytes={s.otherFiles.bytes} />
      </ul>
      <p className="mt-3 text-xs text-muted">没有算进缩略图、搜索索引和实时编辑记录，实际占用会更大。</p>
    </div>
  )
}

function Part({ label, note, bytes }: { label: string, note: string, bytes: number }) {
  return (
    <li className="flex items-baseline gap-3 py-2.5 text-sm">
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 text-xs text-muted">{note}</span>
      <span className="ml-auto shrink-0 tabular-nums">{formatSize(bytes)}</span>
    </li>
  )
}

function Figure({ label, value }: { label: string, value: number }) {
  return (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-0.5 text-xl font-medium">{num(value)}</dd>
    </div>
  )
}

const SubHeading = ({ children, aside }: { children: ReactNode, aside?: ReactNode }) => (
  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
    <h2 className="text-[13px] text-muted">{children}</h2>
    {aside}
  </div>
)

const shortDate = (date: string) => { const [, m, d] = date.split('-'); return `${Number(m)}月${Number(d)}日` }

/** Whole-number gridlines up to the first one at or above `max`, three at most. */
function ticksFor(max: number) {
  let step = 1
  for (let i = 0; max / step > 3; i++) step *= i % 3 === 1 ? 2.5 : 2
  return Array.from({ length: Math.ceil(max / step) }, (_, i) => (i + 1) * step)
}

/**
 * Edits per day, stacked. The legend doubles as the readout: the day under the pointer (or the arrow keys), else all
 * days together. A floating tooltip would leave the screen on phones.
 */
function RecentEdits({ days }: { days: DayEdits[] }) {
  const [at, setAt] = useState<number | null>(null)
  const max = Math.max(...days.map(d => d.web + d.bot))
  if (!max) return <div><SubHeading>最近 {days.length} 天的编辑</SubHeading><p className="text-sm text-muted">这些天还没有编辑</p></div>
  const ticks = ticksFor(max)
  const top = ticks.at(-1)!
  const shown = at === null ? { web: days.reduce((n, d) => n + d.web, 0), bot: days.reduce((n, d) => n + d.bot, 0) } : days[at]
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setAt(Math.min(days.length - 1, Math.max(0, Math.floor((e.clientX - box.left) / box.width * days.length))))
  }
  const step = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!by) return
    e.preventDefault()
    setAt(i => i === null ? days.length - 1 : Math.min(days.length - 1, Math.max(0, i + by)))
  }
  return (
    <div>
      <SubHeading aside={
        <div className="flex items-center gap-3 text-xs text-ink-soft tabular-nums" aria-live="polite">
          <span className="text-muted">{at === null ? '合计' : shortDate(days[at].date)}</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-[2px] bg-chart-web" />网页 {num(shown.web)}</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-[2px] bg-chart-bot" />自动程序 {num(shown.bot)}</span>
        </div>
      }>最近 {days.length} 天的编辑</SubHeading>
      <div className="flex gap-2 pt-2">
        <div className="relative h-28 w-6 shrink-0 text-[11px] text-muted tabular-nums" aria-hidden>
          {[0, ...ticks].map(t => <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${t / top * 100}%` }}>{t}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <div tabIndex={0} role="group" aria-label={`最近 ${days.length} 天每天的编辑次数，用左右方向键逐天查看`}
            onPointerMove={point} onPointerDown={point} onPointerLeave={e => { if (e.pointerType === 'mouse') setAt(null) }} onKeyDown={step} onBlur={() => setAt(null)}
            className="relative flex h-28 border-b border-line-strong outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
            {ticks.map(t => <span key={t} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${t / top * 100}%` }} />)}
            {days.map((d, i) => (
              <div key={d.date} className={cx('relative flex flex-1 flex-col items-center justify-end gap-0.5', at === i && 'bg-ink/5')}>
                {!!d.bot && <span className="w-[64%] max-w-6 min-h-0.5 rounded-t-[3px] bg-chart-bot" style={{ height: `${d.bot / top * 100}%` }} />}
                {!!d.web && <span className={cx('w-[64%] max-w-6 min-h-0.5 bg-chart-web', !d.bot && 'rounded-t-[3px]')} style={{ height: `${d.web / top * 100}%` }} />}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[11px] text-muted" aria-hidden>
            <span>{shortDate(days[0].date)}</span><span>{shortDate(days[Math.floor(days.length / 2)].date)}</span><span>今天</span>
          </div>
        </div>
      </div>
    </div>
  )
}

const BAR = { person: 'bg-chart-web', bot: 'bg-chart-bot', system: 'bg-line-strong' }

function Editors({ editors, total }: { editors: Editor[], total: number }) {
  return (
    <div>
      <SubHeading aside={total > 0 && <span className="text-xs text-muted tabular-nums">共 {num(total)} 次</span>}>谁在编辑</SubHeading>
      {!editors.length && <p className="text-sm text-muted">还没有人编辑过</p>}
      <ul className="space-y-2">
        {editors.map((e, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3 text-[13px] text-ink-soft">
            <span className="truncate">{e.kind === 'bot' ? <BotBadge name={e.name ?? ''} className="max-w-full" /> : e.kind === 'system' ? '导入与系统' : e.name ?? '已注销的用户'}</span>
            <span className="h-1.5"><span className={cx('block h-full min-w-0.5 rounded-r-full', BAR[e.kind])} style={{ width: `${e.edits / editors[0].edits * 100}%` }} /></span>
            <span className="text-right tabular-nums">{num(e.edits)}</span>
          </li>
        ))}
      </ul>
      {!!editors.length && <p className="mt-3 text-xs text-muted">十分钟内的连续修改合并成一次，和页面历史里的条数一致。自动程序是通过 Token 或连接的应用修改的。</p>}
    </div>
  )
}
