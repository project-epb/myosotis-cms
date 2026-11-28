import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Check, CloudOff, History, MoreHorizontal, Trash2, FolderInput, AlertTriangle, Globe, Lock, X } from 'lucide-react'
import { api, movePage } from '../../api'
import { ancestors, refreshTree, setLocalTitle } from '../../store'
import { SYS, normalizeSlug, slugProblem, slugsOf, type Props } from '@/shared/model'
import type { Draft } from '../PageRoute'
import { Button, Modal, Popover, Spinner, cx } from '../primitives'
import { PagePicker } from '../PagePicker'

export function TopBar({ draft }: { draft: Draft }) {
  const page = draft.data!.page
  const crumbs = ancestors(page.id)
  const [menu, setMenu] = useState(false)
  const [moving, setMoving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const navigate = useNavigate()

  const remove = async () => {
    await api(`/api/pages/${page.id}`, { method: 'DELETE' })
    await refreshTree()
    navigate(page.parentId ? `/p/${page.parentId}` : '/')
  }
  const move = async (parentId: string | null) => {
    setMoving(false)
    await movePage(page.id, { parentId })
    await refreshTree()
    await draft.reload()
  }

  return (
    <div className="sticky top-0 z-20 h-12 flex items-center gap-2 px-2 sm:px-4 pl-12 bg-paper/85 backdrop-blur border-b border-transparent">
      <div className="flex items-center gap-1 text-[13px] text-muted min-w-0">
        {crumbs.map(c => (
          <span key={c.id} className="hidden sm:flex items-center gap-1 min-w-0">
            <Link to={`/p/${c.id}`} className="truncate max-w-40 hover:text-ink">{c.title || '未命名'}</Link>
            <span className="text-line-strong">/</span>
          </span>
        ))}
        <span className="truncate max-w-56 text-ink-soft">{(draft.draft.props?.[SYS.title] as string) || '未命名'}</span>
      </div>
      <div className="ml-auto flex items-center gap-1">
        <SaveIndicator draft={draft} />
        <Button size="sm" variant="ghost" onClick={() => void draft.save()} disabled={draft.status === 'saving'} title="立即保存 (⌘S)" className="max-sm:hidden">保存</Button>
        <Link to={`/p/${page.id}/history`} className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[13px] text-ink-soft hover:bg-sunken" title="历史"><History size={14} /><span className="hidden sm:inline">历史</span></Link>
        <div className="relative">
          <Button size="sm" onClick={() => setMenu(true)}><MoreHorizontal size={15} /></Button>
          <Popover open={menu} onClose={() => setMenu(false)} align="right">
            <button onClick={() => { setMenu(false); setMoving(true) }} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-sm text-left"><FolderInput size={14} /> 移动到…</button>
            <button onClick={() => { setMenu(false); setConfirmDelete(true) }} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-sm text-left text-danger"><Trash2 size={14} /> 删除</button>
          </Popover>
        </div>
      </div>
      <PagePicker open={moving} onClose={() => setMoving(false)} onPick={id => void move(id)} placeholder="移动到哪个页面下面？" filter={n => n.id !== page.id} />
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="删除这个页面？">
        <div className="px-5 pb-4 text-sm text-ink-soft">子页面会一起删除。引用它的地方会显示为红链。</div>
        <div className="px-5 pb-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setConfirmDelete(false)}>取消</Button>
          <Button variant="solid" className="bg-danger" onClick={() => void remove()}>删除</Button>
        </div>
      </Modal>
    </div>
  )
}

function SaveIndicator({ draft }: { draft: Draft }) {
  const map = {
    loading: { icon: <Spinner />, text: '加载中', cls: 'text-muted' },
    saved: { icon: <Check size={13} />, text: '已保存', cls: 'text-muted' },
    dirty: { icon: <span className="size-1.5 rounded-full bg-muted" />, text: '未保存', cls: 'text-muted' },
    saving: { icon: <Spinner />, text: '保存中', cls: 'text-muted' },
    offline: { icon: <CloudOff size={13} />, text: '离线未保存', cls: 'text-[#c58a3a]' },
    conflict: { icon: <AlertTriangle size={13} />, text: '有冲突', cls: 'text-danger' },
    error: { icon: <AlertTriangle size={13} />, text: draft.error || '保存失败', cls: 'text-danger' },
  }[draft.status]
  // On phones the quiet states show only their icon; anything needing attention keeps its text.
  const quiet = draft.status === 'saved' || draft.status === 'loading' || draft.status === 'saving' || draft.status === 'dirty'
  return <span className={cx('inline-flex items-center gap-1.5 text-xs mr-1 shrink-0', map.cls)} title={draft.error || map.text}>{map.icon}<span className={cx(quiet && 'hidden sm:inline')}>{map.text}</span></span>
}

export function ConflictBanner({ draft }: { draft: Draft }) {
  if (!draft.conflict) return null
  return (
    <div className="mx-auto max-w-3xl mt-4 rounded-lg border border-danger/40 bg-danger/5 px-4 py-3 text-sm">
      <div className="font-medium text-danger mb-1">这个页面在别处被修改过</div>
      <div className="text-ink-soft mb-3">你的改动基于旧版本。保留你的版本会覆盖别处的修改（旧版本仍可在历史里找回）。</div>
      <div className="flex gap-2">
        <Button size="sm" variant="solid" onClick={() => void draft.resolveConflict('mine')}>保留我的</Button>
        <Button size="sm" variant="outline" onClick={() => void draft.resolveConflict('theirs')}>放弃我的，载入最新</Button>
      </div>
    </div>
  )
}

/** Big serif title bound to sys.title. */
export function TitleInput({ draft, placeholder }: { draft: Draft, placeholder?: string }) {
  const props = draft.draft.props ?? {}
  const title = (props[SYS.title] as string) ?? ''
  return (
    <textarea
      value={title}
      rows={1}
      placeholder={placeholder ?? '未命名'}
      onChange={e => {
        const v = e.target.value.replace(/\n/g, '')
        draft.update('props', { ...props, [SYS.title]: v })
        setLocalTitle(draft.data!.page.id, v)
      }}
      ref={el => { if (el) { el.style.height = '0'; el.style.height = el.scrollHeight + 'px' } }}
      className="w-full resize-none overflow-hidden bg-transparent outline-none font-serif text-[1.7rem] sm:text-[2.1rem] leading-tight font-semibold tracking-wide placeholder:text-muted/50"
    />
  )
}

/** Publication controls: sys.published and sys.slugs (first canonical, the rest aliases). */
export function PublishRow({ draft }: { draft: Draft }) {
  const props = draft.draft.props ?? {}
  const published = props[SYS.published] === true
  const slugs = slugsOf(props)
  const [input, setInput] = useState('')
  const [problem, setProblem] = useState('')
  const set = (patch: Props) => draft.update('props', { ...props, ...patch })
  const setSlugs = (next: string[]) => set({ [SYS.slugs]: next })
  const add = () => {
    const v = normalizeSlug(input)
    if (!v) return
    const p = slugProblem(v) ?? (slugs.includes(v) ? `已经有「${v}」了` : null)
    setProblem(p ?? '')
    if (p) return
    setSlugs([...slugs, v])
    setInput('')
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-muted">
      <button onClick={() => set({ [SYS.published]: !published })}
        className={cx('inline-flex items-center gap-1 h-6 px-2 rounded-full border', published ? 'border-accent/40 text-accent bg-accent-soft' : 'border-line hover:bg-sunken')}>
        {published ? <Globe size={12} /> : <Lock size={12} />}{published ? '已发布' : '未发布'}
      </button>
      <div className="inline-flex flex-wrap items-center gap-1">
        <span className="mr-0.5">slug</span>
        {slugs.map((s, i) => (
          <span key={s} className={cx('group inline-flex items-center gap-0.5 h-6 pl-1.5 pr-0.5 rounded font-mono text-xs', i === 0 ? 'bg-accent-soft text-accent' : 'bg-sunken text-ink-soft')}
            title={i === 0 ? '正式地址' : '别名，访问时跳转到正式地址'}>
            {i > 0
              ? <button onClick={() => setSlugs([s, ...slugs.filter(x => x !== s)])} className="hover:underline" title="设为正式地址">{s}</button>
              : s}
            <button onClick={() => setSlugs(slugs.filter(x => x !== s))} className="size-4 inline-flex items-center justify-center rounded text-muted hover:text-danger" title="移除"><X size={11} /></button>
          </span>
        ))}
        <input value={input} onChange={e => { setInput(e.target.value); setProblem('') }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } else if (e.key === 'Backspace' && !input && slugs.length) setSlugs(slugs.slice(0, -1)) }}
          onBlur={add}
          placeholder={slugs.length ? '+ 别名' : '无，回车添加'}
          className="w-28 bg-transparent px-1.5 py-0.5 rounded font-mono text-xs outline-none hover:bg-sunken focus:bg-sunken text-ink-soft placeholder:text-muted/50" />
        {problem && <span className="text-danger text-xs">{problem}</span>}
      </div>
    </div>
  )
}
