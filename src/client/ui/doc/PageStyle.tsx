import { useState } from 'react'
import { Link } from 'react-router'
import { Paintbrush, Search } from 'lucide-react'
import { SYS, level, modelSuffix, ownStyle, type Props } from '@/shared/model'
import { useInstance } from '../../instance'
import { staleAll } from '../../pageCache'
import { nodeOf, useNodes } from '../../store'
import type { Draft } from '../PageRoute'
import { PagePicker } from '../PagePicker'
import { Button, Modal, cx, useOnce } from '../primitives'

// The style page set on a page or inherited from above (spec: 2026-12-24-page-styles).

function useStyleName() {
  return (id: string) => {
    const n = nodeOf(id)
    return n ? (n.title || '未命名') + modelSuffix(n) : n === null ? '找不到的样式页' : '…'
  }
}

/** In the row under the title, only while some style is set or inherited. */
export function StyleChip({ draft }: { draft: Draft }) {
  const [open, setOpen] = useState(false)
  const page = draft.data!.page
  const styles = draft.data!.styles
  const own = ownStyle(draft.draft.props)
  const nearest = own?.id ?? styles.at(-1)?.id
  useNodes(nearest ? [nearest] : [])
  const name = useStyleName()
  if (!nearest) return null
  const others = new Set([...styles.map(s => s.id), nearest]).size - 1
  return (
    <>
      <button onClick={() => setOpen(true)} title="这个页面套用的样式" className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-line hover:bg-sunken max-w-72">
        <Paintbrush size={12} className="shrink-0" /><span className="truncate">样式：{name(nearest)}</span>
        {!own && <span className="shrink-0 text-muted/80">（继承）</span>}
        {others > 0 && <span className="shrink-0 text-muted/80">等 {others + 1} 份</span>}
      </button>
      <StyleDialog draft={draft} open={open} onClose={() => setOpen(false)} pageId={page.id} />
    </>
  )
}

export function StyleDialog({ draft, open, onClose, pageId }: { draft: Draft, open: boolean, onClose: () => void, pageId: string }) {
  const [picking, setPicking] = useState(false)
  const { css } = useInstance()
  const props = draft.draft.props ?? {}
  const own = ownStyle(props)
  const inherited = draft.data!.styles.filter(s => s.from !== pageId)
  useNodes(open ? [...inherited.flatMap(s => [s.id, s.from]), ...(own ? [own.id] : [])] : [])
  const name = useStyleName()
  const canChange = draft.data!.access >= level('full')
  const [change, busy] = useOnce(async (next: { id: string, pageOnly: boolean } | null) => {
    const { [SYS.style]: _, [SYS.styleScope]: __, ...rest } = draft.draft.props ?? {}
    draft.update('props', { ...rest, ...(next ? { [SYS.style]: next.id, ...(next.pageOnly ? { [SYS.styleScope]: 'page' } : {}) } : {}) } as Props)
    await draft.save()
    // Pages below read earlier may have it too.
    staleAll()
    await draft.reload()
  })
  const scope = (pageOnly: boolean, label: string) => (
    <button disabled={!canChange || busy} onClick={() => own && void change({ id: own.id, pageOnly })}
      className={cx('h-7 px-2.5 text-[13px]', own?.pageOnly === pageOnly ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:bg-sunken')}>{label}</button>
  )
  return (
    <>
      <Modal open={open && !picking} onClose={onClose} title="样式">
        <div className="px-5 pb-5 text-sm space-y-4">
          <p className="text-[13px] text-muted">选一个样式页，套用到这个页面。公开站点上作用于整页，后台只作用于正文。选中的样式会随公开页面发给访客，即使样式页本身没有公开。</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={!canChange || busy} onClick={() => setPicking(true)}><Search size={13} /> {own ? name(own.id) : '不使用'}</Button>
            {own && <div className="inline-flex rounded-md border border-line overflow-hidden">{scope(false, '本页及子页面')}{scope(true, '仅本页')}</div>}
            {own && <Link to={`/p/${own.id}`} onClick={onClose} className="text-[13px] text-accent hover:underline">打开</Link>}
            {own && canChange && <Button size="sm" disabled={busy} onClick={() => void change(null)}>不使用</Button>}
          </div>
          {!canChange && <p className="text-xs text-muted">修改样式需要这个页面的完全访问权限。</p>}
          {draft.error && <p className="text-xs text-danger">{draft.error}</p>}
          {!css && <p className="text-xs text-muted">此实例关闭了样式页，选了也不会生效。</p>}
          {inherited.length > 0 && (
            <div>
              <div className="text-xs text-muted mb-1">继承自上级（近的盖过远的，本页的盖过它们）</div>
              <ul className="space-y-1">
                {[...inherited].reverse().map(s => (
                  <li key={s.from} className="flex flex-wrap items-center gap-x-1.5">
                    <Link to={`/p/${s.id}`} onClick={onClose} className="text-accent hover:underline">{name(s.id)}</Link>
                    <span className="text-muted">来自</span>
                    {nodeOf(s.from) ? <Link to={`/p/${s.from}`} onClick={onClose} className="hover:underline">{nodeOf(s.from)!.title || '未命名'}</Link> : <span className="text-muted">你看不到的上级页面</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Modal>
      <PagePicker open={picking} onClose={() => setPicking(false)} title="选择样式页" placeholder="搜索这个工作区的样式页…"
        filter={n => n.contentModel === 'css'} onPick={id => { setPicking(false); void change({ id, pageOnly: own?.pageOnly ?? false }) }} />
    </>
  )
}
