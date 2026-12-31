import { ModelSuffix } from './PageMedia'
import { StyleChip, StyleDialog } from './PageStyle'
import { useEffect, useReducer, useState } from 'react'
import { Link } from 'react-router'
import { StatusIcon, WARN } from '../StatusIcon'
import { useLoading } from '../skeletons'
import type { Staleness } from '../collection/StaleNote'
import { Check, CloudOff, History, MoreHorizontal, AlertTriangle, Globe, Lock, X, Users, ChevronDown, ChevronsRight, Maximize2, PanelRight, AppWindow, Square, ExternalLink, Paintbrush, Presentation, Download, Waypoints } from 'lucide-react'
import { nodeOf, setLocalTitle, useTreeVersion } from '../../store'
import { ACCESS, ACCESS_HINT, ACCESS_LABEL, SYS, accessAt, level, normalizeSlug, ownAccess, ownPublic, setOwnAccess, slugProblem, slugsOf, type Access, type Props, contentModelOf, modelSuffix } from '@/shared/model'
import { parseCanvas, toCanvasFile } from '@/shared/canvas'
import { botNameOf } from '@/shared/log'
import type { Draft } from '../PageRoute'
import type { PageRoom } from '../../room'
import { loginPath } from '../../signInPath'
import { useMe } from '../../me'
import { dropLeftover, useLeftovers } from '../../leftover'
import { useReadOnly } from '../../readOnly'
import { readOnlyText } from '@/shared/read-only'
import { Button, Popover, Spinner, cx } from '../primitives'
import { useInPeek } from '../peek'
import { sendNewPages, useMark, useUnsent } from '../../newPages'
import { LocalBanner, MARK_TEXT, markIcon } from '../NewPages'
import { toggleSlides } from '../slides/asSlides'
import { MenuItem, PageMenu } from './PageMenu'
import { PEEK_MODE_LABEL, savePrefs, type Prefs } from '../../prefs'

export function TopBar({ draft, room, rows }: { draft: Draft, room: PageRoom | null, /** A collection's rows not known to be current: locked until they are. */ rows?: Staleness }) {
  const page = draft.data!.page
  // From the page payload; the cache carries renames made since.
  useTreeVersion()
  const crumbs = draft.data!.ancestors.map(a => nodeOf(a.id) ?? a)
  const [menu, setMenu] = useState(false)
  const [styling, setStyling] = useState(false)
  const peek = useInPeek()
  const unsent = !!useUnsent(page.id), mark = useMark(page.id)

  const model = contentModelOf(draft.draft.props ?? draft.data!.slots.props), isCanvas = model === 'canvas'
  const convertible = page.kind === 'page' && draft.data!.access >= level('edit') && (model === 'markdown' || model === 'slides')
  const exportCanvas = () => {
    setMenu(false)
    const url = URL.createObjectURL(new Blob([toCanvasFile(parseCanvas(room?.ready ? room.value : draft.data!.slots.main ?? ''))], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `${((draft.draft.props?.[SYS.title] as string) || '未命名').replace(/[\\/:*?"<>|]/g, '_')}.canvas` })
    a.click()
    // Revoked later: some browsers start the download after the click has returned.
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  return (
    <div data-page-bar className={cx('sticky z-20 h-12', peek ? 'top-0' : 'top-(--myo-top,0px)', ' flex items-center gap-2 pr-2 sm:pr-4 bg-paper/85 backdrop-blur border-b border-transparent', peek ? 'pl-2 sm:pl-4' : 'pl-(--nav-room,3rem) transition-[padding] duration-200 ease-out')}>
      {peek && (
        <div className="flex items-center gap-0.5 shrink-0 -ml-1">
          <Button size="sm" onClick={peek.close} title="关闭 (Esc)">{peek.mode === 'center' ? <X size={16} /> : <ChevronsRight size={16} />}</Button>
          <Button size="sm" onClick={peek.expand} title="以整页打开"><Maximize2 size={14} /></Button>
          <PeekModeMenu pageId={page.id} />
        </div>
      )}
      <div className={cx('flex items-center gap-1 text-[13px] text-muted min-w-0', peek && 'hidden')}>
        {/* Narrow screens keep only the parent, with … for deeper levels; going up repeats from there. */}
        {crumbs.length > 1 && <span className="sm:hidden flex items-center gap-1 shrink-0"><span>…</span><span className="text-line-strong">/</span></span>}
        {crumbs.map((c, i) => (
          <span key={c.id} className={cx('items-center gap-1 min-w-0', i === crumbs.length - 1 ? 'flex' : 'hidden sm:flex')}>
            <Link to={`/p/${c.id}`} className="truncate max-w-28 sm:max-w-40 hover:text-ink">{c.title || '未命名'}</Link>
            <span className="text-line-strong">/</span>
          </span>
        ))}
        <span className="min-w-0 flex"><span className="truncate max-w-56 text-ink-soft">{(draft.draft.props?.[SYS.title] as string) || '未命名'}</span><ModelSuffix node={{ title: (draft.draft.props?.[SYS.title] as string) ?? '', contentModel: contentModelOf(draft.draft.props) }} /></span>
      </div>
      <div className="ml-auto flex items-center gap-1">
        <StatusDot draft={draft} room={room} rows={rows} />
        {unsent && mark === 'sign-in' && <Link to={loginPath()} className="inline-flex items-center h-7 px-2 rounded-md text-[13px] text-accent hover:bg-sunken shrink-0">重新登录</Link>}
        <Button size="sm" variant="ghost" onClick={() => { if (unsent) sendNewPages(); else void draft.save() }} disabled={draft.status === 'saving' || mark === 'local'} title="立即保存 (⌘S)" className="max-sm:hidden">保存</Button>
        {!unsent && <>
        <Link to={`/p/${page.id}/history`} className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[13px] text-ink-soft hover:bg-sunken" title="历史"><History size={14} /><span className="hidden sm:inline">历史</span></Link>
        <Link to={`/p/${page.id}/graph`} className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[13px] text-ink-soft hover:bg-sunken" title="关系图"><Waypoints size={14} /><span className="hidden sm:inline">关系图</span></Link>
        </>}
        <div className="relative">
          <Button size="sm" onClick={() => setMenu(true)}><MoreHorizontal size={15} /></Button>
          <PageMenu page={{ ...page, title: (draft.draft.props?.[SYS.title] as string) ?? '' }} open={menu} onClose={() => setMenu(false)} align="right" onMoved={() => draft.reload()}>
            <MenuItem icon={<Paintbrush size={14} />} onClick={() => { setMenu(false); setStyling(true) }}>样式…</MenuItem>
            {/* One look for both states, or it seems gone once used. */}
            {convertible && <MenuItem icon={<Presentation size={14} />} onClick={() => { setMenu(false); toggleSlides(draft) }}>作为幻灯片{model === 'slides' && <Check size={14} className="ml-auto text-accent" aria-label="已开启" />}</MenuItem>}
            {isCanvas && <MenuItem icon={<Download size={14} />} onClick={exportCanvas}>导出 .canvas 文件</MenuItem>}
          </PageMenu>
        </div>
      </div>
      <StyleDialog draft={draft} open={styling} onClose={() => setStyling(false)} pageId={page.id} />
    </div>
  )
}

const OK = '#5a9a62'
const dot = (color: string, extra?: string) => <span className={cx('size-2 rounded-full', extra)} style={{ background: color }} />

/**
 * One dot for the page and the network: the fields' autosave (draft) and the body's room together. Quiet states
 * are a plain dot; work in progress moves; anything needing attention is an icon. Hover lists who is here.
 */
function StatusDot({ draft, room, rows }: { draft: Draft, room: PageRoom | null, rows?: Staleness }) {
  const { skeleton: checkingRows } = useLoading(rows === 'checking', 300)
  const peers = usePeers(room)
  const s = draft.status
  const readOnly = useReadOnly()
  const id = draft.data!.page.id, unsent = !!useUnsent(id), mark = useMark(id)
  // What says that the edits are on this device would be wrong now.
  const unstored = (draft.unstored || room?.stored === false) && s !== 'conflict' && s !== 'error' && !readOnly && mark !== 'local' && mark !== 'sign-in'
  const offline = s === 'offline' || room?.status === 'offline' || mark === 'waiting'
  const [icon, label] =
    unstored && offline ? [<AlertTriangle size={14} className="text-danger" />, '当前离线，这台设备也暂时存不了内容：请先不要关闭这个页面，联网后会自动保存']
    : unstored ? [<AlertTriangle size={14} style={{ color: WARN }} />, '这台设备暂时存不了内容，联网时仍会保存到服务器']
    : unsent && mark ? [markIcon(mark, 14), MARK_TEXT[mark]]
    : unsent ? [<Spinner />, '正在保存']
    : s === 'conflict' ? [<AlertTriangle size={14} className="text-danger" />, '内容已在别处更新：直接保存会覆盖对方的改动，需要您选择保留哪一份']
    : s === 'error' ? [<AlertTriangle size={14} className="text-danger" />, draft.error || '保存失败：您的改动尚未同步']
    : s === 'loading' ? [<Spinner />, '正在获取最新内容……期间的改动会在完成后保存']
    : readOnly ? [<Lock size={14} className="text-muted" />, readOnlyText(readOnly)]
    : s === 'offline' || room?.status === 'offline' ? [<CloudOff size={14} style={{ color: WARN }} />, '当前离线：您的改动已保存在本机，联网后自动同步']
    : rows === 'failed' ? [<CloudOff size={14} style={{ color: WARN }} />, '未能加载最新内容：您看到的是上次访问的缓存，在此基础上修改可能会覆盖较新的内容']
    : checkingRows ? [<Spinner />, '正在获取最新内容……']
    : s === 'saving' ? [<Spinner />, '正在保存']
    : room?.status === 'connecting' ? [dot(WARN, 'motion-safe:animate-pulse'), '正在连接']
    : s === 'dirty' ? [<span className="size-2 rounded-full border-[1.5px] border-muted" />, '有改动等待保存']
    : [dot(OK), room ? '已同步' : '已保存']
  return <StatusIcon icon={icon} label={label} more={peers && <span className="block mt-1 pt-1 border-t border-line">{peers.title}<span className="block text-muted">{peers.names}</span></span>} />
}

/** Who has the body open, from the room's awareness: this tab, the user's other tabs and devices, others, agents. */
function usePeers(room: PageRoom | null): { title: string, names: string } | null {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const aw = room?.awareness
  useEffect(() => {
    if (!aw) return
    aw.on('change', rerender)
    return () => aw.off('change', rerender)
  }, [aw])
  if (!aw || room.status !== 'online') return null
  const myId = (aw.getLocalState()?.user as { id?: string } | undefined)?.id
  let own = 0
  const others: string[] = []
  for (const [client, st] of aw.getStates()) {
    const user = st.user as { id?: string, name?: string } | undefined
    if (client === aw.clientID || !user) continue
    if (user.id && user.id === myId) own++
    else others.push(user.name || '未命名')
  }
  const names = ['你（这个窗口）', ...(own ? [`你的其他窗口或设备 ×${own}`] : []), ...others]
  return { title: `此页 ${1 + own + others.length} 个连接`, names: names.join('、') }
}

/** What stands between the person and the page as it is now: text left over from a body replaced meanwhile, edits by others. */
export function ConflictBanner({ draft }: { draft: Draft }) {
  return <><LocalBanner id={draft.data!.page.id} /><LeftoverBanner pageId={draft.data!.page.id} /><FieldConflict draft={draft} /></>
}

function LeftoverBanner({ pageId }: { pageId: string }) {
  const userId = useMe()?.id ?? ''
  const [copied, setCopied] = useState(0)
  return useLeftovers(userId, pageId).map(l => (
    <div key={l.at} className="mx-auto max-w-3xl mt-4 rounded-lg border border-danger/40 bg-danger/5 px-4 py-3 text-sm">
      <div className="font-medium text-danger mb-1">这页的正文更新过，你写的一些内容没能存进去</div>
      <div className="text-ink-soft mb-2">下面是你当时的全文，只留在这台设备上。需要的部分可以复制出来，补回正文。</div>
      <details className="mb-3">
        <summary className="cursor-pointer text-ink-soft">查看全文</summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded bg-sunken p-3 text-[13px] font-mono whitespace-pre-wrap wrap-anywhere">{l.text}</pre>
      </details>
      <div className="flex gap-2">
        <Button size="sm" variant="solid" onClick={() => void navigator.clipboard.writeText(l.text).then(() => setCopied(l.at))}>{copied === l.at ? '已复制' : '复制全文'}</Button>
        <Button size="sm" variant="outline" onClick={() => dropLeftover(userId, pageId, l)}>不再保留</Button>
      </div>
    </div>
  ))
}

function FieldConflict({ draft }: { draft: Draft }) {
  if (!draft.conflict && draft.remote) {
    const bot = botNameOf(draft.remote)
    const who = bot !== null ? `自动程序「${bot || '未命名'}」` : '另一个窗口'
    return (
      <div className="mx-auto max-w-3xl mt-4 rounded-lg border border-accent/40 bg-accent-soft px-4 py-2.5 text-sm flex flex-wrap items-center gap-3">
        <span className="flex-1">这页刚被 {who} 修改了。你有未保存的内容，保存时会提示合并。</span>
        <Button size="sm" variant="outline" onClick={() => void draft.discardAndReload()}>放弃我的修改并加载最新</Button>
      </div>
    )
  }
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
  const suffix = modelSuffix({ title, contentModel: contentModelOf(props) })
  const type = 'font-body text-[1.7rem] sm:text-[2.1rem] leading-tight font-semibold tracking-wide'
  const input = (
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
      className={cx('block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted/50', type)}
    />
  )
  // The wrapper stays without a suffix too: typing ".css" by hand drops it, and a remounted textarea would lose focus.
  // A textarea cannot hold styled text: an invisible copy of the title under it wraps the same way and carries the suffix.
  return (
    <div className="grid *:[grid-area:1/1]">
      <div aria-hidden className={cx('pointer-events-none whitespace-pre-wrap wrap-break-word', type)}>
        <span className="invisible">{title || (placeholder ?? '未命名')}</span>{suffix && <span className="inline-block font-normal text-muted/50">{suffix}</span>}
      </div>
      {input}
    </div>
  )
}

/** Access (as in Notion: member default and published to the web, own or inherited) and sys.slugs (first canonical, the rest aliases). */
export function PublishRow({ draft }: { draft: Draft }) {
  const props = draft.draft.props ?? {}
  useTreeVersion()
  const parentId = draft.data!.page.parentId
  const known = draft.data!.ancestors.find(a => a.id === parentId)
  const parent = parentId && known ? nodeOf(parentId) ?? known : undefined
  const inheritedAccess = accessAt(parent?.memberAccess ?? 0)
  const inheritedPublic = parent?.isPublic ?? false
  const ownA = ownAccess(props), ownP = ownPublic(props)
  const members: Access = ownA ?? inheritedAccess
  const pub = ownP ?? inheritedPublic
  const copyableAbove = draft.data!.copyableAbove ?? false
  const copyable = SYS.copyable in props ? props[SYS.copyable] === true : copyableAbove
  // Kept only where it differs from what the page would inherit.
  const setCopyable = (on: boolean) => { const { [SYS.copyable]: _, ...rest } = props; draft.update('props', on === copyableAbove ? rest : { ...rest, [SYS.copyable]: on }) }
  // Only full access may change who sees the page; others see where it stands.
  const unsent = !!useUnsent(draft.data!.page.id), canChange = draft.data!.access >= level('full') && !unsent
  const [accessOpen, setAccessOpen] = useState(false)
  // Descendants' inherited access reaches the page cache when the save lands: its live message asks for a reread.
  const change = (patch: { access?: Access | null, public?: boolean | null }) => draft.update('props', setOwnAccess(props, patch))
  const row = (active: boolean, onClick: () => void, label: string, hint?: string) => (
    <button onClick={onClick} className={cx('w-full text-left px-2.5 py-1.5 rounded text-sm hover:bg-sunken', active && 'bg-accent-soft')}>
      {label}{hint && <span className="block text-[11px] text-muted">{hint}</span>}
    </button>
  )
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
      <div className="relative">
        <button onClick={() => canChange && setAccessOpen(o => !o)} title={canChange ? '权限：谁能看到、修改这个页面' : unsent ? '提交到服务器之后才能设置权限' : '你没有修改权限设置的权限'}
          className={cx('inline-flex items-center gap-1 h-6 px-2 rounded-full border', pub ? 'border-accent/40 text-accent bg-accent-soft' : 'border-line', canChange ? 'hover:bg-sunken' : 'cursor-default')}>
          {pub ? <Globe size={12} /> : members === 'none' ? <Lock size={12} /> : <Users size={12} />}
          {pub ? '公开' : members === 'none' ? '私人' : `成员${ACCESS_LABEL[members]}`}
          {ownA === undefined && ownP === undefined && <span className="text-muted/80">（继承）</span>}
          {canChange && <ChevronDown size={11} />}
        </button>
        <Popover open={accessOpen} onClose={() => setAccessOpen(false)} className="w-64 p-1">
          <div className="px-2.5 pt-1 pb-0.5 text-[11px] text-muted">工作区成员</div>
          {row(ownA === undefined, () => change({ access: null }), '继承上级', `当前：${ACCESS_LABEL[inheritedAccess]}`)}
          {ACCESS.map(a => <div key={a}>{row(ownA === a, () => change({ access: a }), ACCESS_LABEL[a], a === 'none' ? '私人：只有你和被单独授权的人能看到' : ACCESS_HINT[a])}</div>)}
          <div className="px-2.5 pt-2 pb-0.5 text-[11px] text-muted border-t border-line mt-1">发布到网络</div>
          {row(ownP === undefined, () => change({ public: null }), '继承上级', `当前：${inheritedPublic ? '公开' : '不公开'}`)}
          {row(ownP === true, () => change({ public: true }), '公开', '任何人可读：网站（CMS）与公开站点')}
          {row(ownP === false, () => change({ public: false }), '不公开')}
          {pub && (
            <label className="flex items-start gap-2 px-2.5 py-1.5 rounded text-sm hover:bg-sunken cursor-pointer">
              <input type="checkbox" checked={copyable} onChange={e => setCopyable(e.target.checked)} className="mt-1 accent-[var(--myo-accent)]" />
              <span>允许复制<span className="block text-[11px] text-muted">其他人可以把它和公开的子页面复制到自己的工作区</span></span>
            </label>
          )}
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] text-muted border-t border-line mt-1">子页面默认继承这里的设置。</div>
        </Popover>
      </div>
      <StyleChip draft={draft} />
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
      <input value={typeof props[SYS.description] === 'string' ? props[SYS.description] as string : ''}
        onChange={e => { const next: Props = { ...props, [SYS.description]: e.target.value }; if (!e.target.value) delete next[SYS.description]; draft.update('props', next) }}
        placeholder="摘要：一句话介绍，网站用作搜索引擎描述"
        className="basis-full bg-transparent px-1.5 py-0.5 -mx-1.5 rounded text-xs outline-none hover:bg-sunken focus:bg-sunken text-ink-soft placeholder:text-muted/50" />
    </div>
  )
}

const PEEK_MODE_ICON: Record<Prefs['peekMode'], React.ReactNode> = {
  side: <PanelRight size={14} />, center: <AppWindow size={14} />, page: <Square size={14} />,
}

/** How collection members open. Picking a mode changes the reader's preference; a new tab is a one-off. */
function PeekModeMenu({ pageId }: { pageId: string }) {
  const peek = useInPeek()!
  const [open, setOpen] = useState(false)
  const pick = (mode: Prefs['peekMode']) => {
    setOpen(false)
    void savePrefs({ peekMode: mode })
    if (mode === 'page') peek.expand()
  }
  return (
    <div className="relative">
      <Button size="sm" onClick={() => setOpen(o => !o)} title="打开方式">{PEEK_MODE_ICON[peek.mode]}<ChevronDown size={11} className="text-muted" /></Button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-44 p-1">
        {(Object.keys(PEEK_MODE_LABEL) as Prefs['peekMode'][]).map(m => (
          <button key={m} onClick={() => pick(m)} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-sm text-left">
            {PEEK_MODE_ICON[m]} <span className="flex-1">{PEEK_MODE_LABEL[m]}</span>{peek.mode === m && <Check size={14} className="text-accent" />}
          </button>
        ))}
        <div className="my-1 border-t border-line" />
        <button onClick={() => { setOpen(false); window.open(`/p/${pageId}`, '_blank', 'noopener'); peek.close() }} className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-sunken text-sm text-left">
          <ExternalLink size={14} /> 新标签页打开
        </button>
      </Popover>
    </div>
  )
}
