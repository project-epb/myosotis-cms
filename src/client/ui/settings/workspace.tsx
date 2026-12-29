import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Search } from 'lucide-react'
import { useInstance } from '../../instance'
import { api } from '../../api'
import { Button, Spinner, cx } from '../primitives'
import { EMOJI_STYLES, EMOJI_STYLE_LABEL, type EmojiStyle } from '@/shared/emoji-style'
import { BODY_FONTS, BODY_FONT_LABEL, MEMBER_ROLE_LABEL, aliasProblem, type BodyFont, type MemberRole } from '@/shared/model'
import { loadWorkspaces, useChildren, useNode, wsApi } from '../../store'
import { PagePicker } from '../PagePicker'
import { MediaPopover, PageIcon } from '../doc/PageMedia'
import { EmojiIcon } from '../icons/EmojiIcon'

export interface SiteSettings { home?: string, index?: boolean, canonical?: string }
export interface WorkspaceDetail { id: string, name: string, icon: string | null, alias: string | null, font: BodyFont, mentionIcons: boolean, emojiStyle: EmojiStyle, cssPageId: string | null, keepExif: boolean, site: SiteSettings, role: MemberRole }

/** The workspace's name and icon (shown in the switcher) and the typography of its pages. */
export function WorkspaceGeneral({ ws, editable, onSaved }: { ws: WorkspaceDetail, editable: boolean, onSaved: () => void }) {
  const [name, setName] = useState(ws.name)
  const [error, setError] = useState('')
  useEffect(() => { setName(ws.name) }, [ws.name])
  type Patch = { name?: string, icon?: string | null, font?: BodyFont, mentionIcons?: boolean, emojiStyle?: EmojiStyle, cssPageId?: string | null, keepExif?: boolean }
  const send = async (patch: Patch) => { await api(`/api/workspaces/${ws.id}`, { method: 'PATCH', body: patch }); await loadWorkspaces(); onSaved() }
  const save = async (patch: Patch) => {
    setError('')
    try { await send(patch) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
  }
  const choice = (active: boolean) => cx('h-8 px-3 rounded-md border text-sm disabled:opacity-60', active ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink-soft enabled:hover:border-line-strong')
  return (
    <section className="space-y-8">
      <div>
        <p className="text-[13px] text-muted mb-3">页面、文件、Token 和公开站点都按工作区分开。</p>
        <div className="flex items-center gap-3">
          <MediaPopover kind="icon" value={ws.icon} disabled={!editable} onChange={v => send({ icon: v })}
            trigger={<span className="size-9 shrink-0 rounded-lg border border-line bg-surface flex items-center justify-center"><PageIcon icon={ws.icon} size={20} fallback={<span className="text-muted text-sm">{[...name][0]}</span>} /></span>} />
          <input value={name} disabled={!editable} onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() !== ws.name) void save({ name }) }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            className="flex-1 min-w-0 h-9 rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-accent disabled:opacity-60" />
        </div>
      </div>
      <div>
        <h2 className="text-[15px] font-medium mb-1">排版</h2>
        <p className="text-[13px] text-muted mb-3">这个工作区的页面在后台、公开站点和分享页上都这样显示。</p>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-16 shrink-0 text-muted">正文字体</span>
            {BODY_FONTS.map(f => (
              <button key={f} disabled={!editable} onClick={() => void save({ font: f })} className={choice(ws.font === f)}
                style={{ fontFamily: `var(--font-${f})` }}>{BODY_FONT_LABEL[f]}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-16 shrink-0 text-muted">图标</span>
            {EMOJI_STYLES.map(s => (
              <button key={s} disabled={!editable} aria-pressed={ws.emojiStyle === s} onClick={() => void save({ emojiStyle: s })} className={cx(choice(ws.emojiStyle === s), 'inline-flex items-center gap-1.5')}>
                <EmojiIcon emoji="🐱" size={18} emojiStyle={s} />{EMOJI_STYLE_LABEL[s]}
              </button>
            ))}
          </div>
          <p className="text-[13px] text-muted">
            页面和工作区图标里的 emoji 用这种风格显示，正文里的不变。选「系统自带」时，每位访客看到的是自己系统的样子；某种风格里没有的 emoji 也这样显示。
            图形来自 <a href="https://github.com/microsoft/fluentui-emoji" target="_blank" rel="noopener" className="text-accent hover:underline">Fluent Emoji</a>（Microsoft，MIT 许可）
            和 <a href="https://github.com/jdecked/twemoji" target="_blank" rel="noopener" className="text-accent hover:underline">Twemoji</a>（Twitter 及其他贡献者，<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener" className="text-accent hover:underline">CC BY 4.0</a> 许可）。
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!editable} checked={ws.mentionIcons} onChange={e => void save({ mentionIcons: e.target.checked })} className="accent-[var(--myo-accent)]" />
            页面链接前显示目标页面的图标
          </label>
        </div>
      </div>
      <GlobalCss pageId={ws.cssPageId} editable={editable} onChange={id => void save({ cssPageId: id })} />
      <div>
        <h2 className="text-[15px] font-medium mb-1">上传的照片和视频</h2>
        <p className="text-[13px] text-muted mb-3">
          手机和相机会在照片和视频里记下拍摄的地点、时间和机型，拿到文件的人都能读出来。这里的选择只影响之后上传的，已经上传的不变。
        </p>
        <div className="space-y-2">
          {PHOTO_CHOICES.map(c => (
            <label key={c.label} className={cx('flex gap-3 items-start rounded-lg border p-3', ws.keepExif === c.keep ? 'border-accent' : 'border-line', editable ? 'cursor-pointer' : 'opacity-60')}>
              <input type="radio" name="keep-exif" className="mt-1 accent-[var(--myo-accent)]" disabled={!editable} checked={ws.keepExif === c.keep} onChange={() => void save({ keepExif: c.keep })} />
              <span>
                <span className="text-sm">{c.label}</span>
                <span className="block text-[13px] text-muted">{c.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      {error && <div className="text-xs text-danger">{error}</div>}
    </section>
  )
}

const PHOTO_CHOICES = [
  { keep: false, label: '清理拍摄信息', hint: '去掉地点、时间、机型和作者，画面不变，HDR 和动态照片的效果都在。MP4 和 MOV 视频也会清理，GIF 等其他格式不会。' },
  { keep: true, label: '保留原文件', hint: '文件原样保存，适合当作生活记录。公开页面上的图片和视频，访客也能读出在哪里、什么时候拍的。' },
]

/** The style page applied to the whole workspace (spec: 2026-12-24-css-pages). */
function GlobalCss({ pageId, editable, onChange }: { pageId: string | null, editable: boolean, onChange: (id: string | null) => void }) {
  const [picking, setPicking] = useState(false)
  const page = useNode(pageId)
  const { css } = useInstance()
  return (
    <div>
      <h2 className="text-[15px] font-medium mb-1">全局 CSS</h2>
      <p className="text-[13px] text-muted mb-3">
        选一个样式页，作用于整个公开站点和分享页；在后台只作用于正文。选中的样式会随公开页面发给访客，即使样式页本身没有公开。能编辑这个样式页的人，就能改变整个站点的外观。
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button size="sm" variant="outline" disabled={!editable} onClick={() => setPicking(true)}><Search size={13} /> {pageId ? (page === null ? '找不到这个页面' : page?.title || '未命名') : '不使用'}</Button>
        {pageId && page && <Link to={`/p/${pageId}`} className="text-[13px] text-accent hover:underline">打开</Link>}
        {pageId && editable && <Button size="sm" onClick={() => onChange(null)}>不使用</Button>}
        {!css && <span className="text-xs text-muted">此实例关闭了样式页，选了也不会生效</span>}
      </div>
      <PagePicker open={picking} onClose={() => setPicking(false)} title="选择全局 CSS" placeholder="搜索这个工作区的样式页…"
        filter={n => n.contentModel === 'css'} onPick={id => { setPicking(false); onChange(id) }} />
    </div>
  )
}

export function Members() {
  const [members, setMembers] = useState<{ userId: string, name: string, email: string, role: MemberRole }[]>([])
  useEffect(() => { void api<typeof members>(wsApi('/members')).then(setMembers) }, [])
  return (
    <section>
      <p className="text-[13px] text-muted mb-3">所有者管理工作区；成员按页面的「成员权限」访问；访客只能访问单独授权给他们的页面。</p>
      <ul className="divide-y divide-line border-y border-line">
        {members.map(m => (
          <li key={m.userId} className="flex items-center gap-3 py-2 text-sm">
            <span className="truncate">{m.name}</span>
            <span className="text-xs text-muted truncate">{m.email}</span>
            <span className="ml-auto text-[11px] px-1.5 rounded bg-sunken text-muted">{MEMBER_ROLE_LABEL[m.role]}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The workspace's public site: alias, home page, indexing and canonical URLs. */
export function PublicSite({ ws, onSaved }: { ws: WorkspaceDetail, onSaved: () => void }) {
  const [site, setSite] = useState<SiteSettings>(ws.site)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [picking, setPicking] = useState(false)
  const [aliasInput, setAliasInput] = useState(ws.alias ?? '')
  const [aliasError, setAliasError] = useState('')
  useEffect(() => { setSite(ws.site); setAliasInput(ws.alias ?? '') }, [ws])
  const seg = ws.alias ?? ws.id
  const claim = async () => {
    const v = aliasInput.trim().toLowerCase()
    const problem = aliasProblem(v)
    if (problem) { setAliasError(problem); return }
    try { await api(`/api/workspaces/${ws.id}/alias`, { method: 'PUT', body: { alias: v } }); setAliasError(''); onSaved() } catch (e) { setAliasError(e instanceof Error ? e.message : '申请失败') }
  }
  const release = async () => { await api(`/api/workspaces/${ws.id}/alias`, { method: 'DELETE' }); setAliasInput(''); onSaved() }
  const save = async (next: SiteSettings) => {
    setSite(next); setSaving(true); setError('')
    try { setSite(await api<SiteSettings>(`/api/workspaces/${ws.id}/site`, { method: 'PUT', body: next })) } catch (e) { setError(e instanceof Error ? e.message : '保存失败') } finally { setSaving(false) }
  }
  // Without a chosen home the site opens the first public top-level page.
  const fallbackHome = useChildren(null)?.nodes.find(n => !n.parentId && n.isPublic)
  const chosen = useNode(site.home)
  const homeOk = site.home ? !!chosen?.isPublic : !!fallbackHome
  return (
    <section>
      <p className="text-[13px] text-muted mb-4">
        发布到网络的页面可以在 <code className="font-mono text-xs">/s/&lt;工作区&gt;/&lt;页面 slug&gt;</code> 直接浏览（只读）。这里设置站点首页，
        以及是否允许搜索引擎收录（默认不允许）；如果这些页面在你自己的网站上也有，填上 canonical 地址模板，搜索引擎会把权重算给你的网站。
      </p>
      <div className="rounded-lg border border-line p-3 text-sm space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 mr-auto"><input type="checkbox" checked={!!site.index} onChange={e => void save({ ...site, index: e.target.checked })} className="accent-[var(--myo-accent)]" /> 允许搜索引擎收录</label>
          {saving && <Spinner />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted shrink-0">别名</span>
          <span className="text-xs text-muted font-mono">/s/</span>
          <input value={aliasInput} onChange={e => { setAliasInput(e.target.value.toLowerCase()); setAliasError('') }} onKeyDown={e => { if (e.key === 'Enter') void claim() }}
            placeholder="至少 3 个字符，如 wiki" className="h-8 w-40 rounded-md border border-line bg-surface px-2.5 text-sm font-mono outline-none focus:border-accent" />
          <Button size="sm" variant="outline" disabled={aliasInput === (ws.alias ?? '') || !aliasInput} onClick={() => void claim()}>{ws.alias ? '修改' : '申请'}</Button>
          {ws.alias && <Button size="sm" onClick={() => void release()}>释放</Button>}
          {aliasError && <span className="text-xs text-danger">{aliasError}</span>}
          {!aliasError && <span className="text-[11px] text-muted">全站唯一，先到先得；每个工作区一个</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted shrink-0">首页</span>
          <Button size="sm" variant="outline" onClick={() => setPicking(true)} title="从这个工作区的公开页面中搜索">
            <Search size={13} /> {site.home ? (chosen?.title || '未命名') : `${fallbackHome?.title || '未命名'}（第一个公开的顶层页面）`}
          </Button>
          {site.home && <Button size="sm" onClick={() => void save({ ...site, home: undefined })}>恢复默认</Button>}
          <PagePicker open={picking} onClose={() => setPicking(false)} title="选择首页" placeholder="搜索这个工作区的公开页面…"
            filter={n => n.isPublic} onPick={id => { setPicking(false); void save({ ...site, home: id }) }} />
        </div>
        <input defaultValue={site.canonical ?? ''} onBlur={e => { if (e.target.value !== (site.canonical ?? '')) void save({ ...site, canonical: e.target.value.trim() || undefined }) }}
          placeholder="canonical 地址模板，可选，如 https://example.com/wiki/{slug}" className="w-full h-8 rounded-md border border-line bg-surface px-2.5 text-xs font-mono outline-none focus:border-accent" />
        {error && <div className="text-xs text-danger">{error}</div>}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {homeOk
            ? <a href={`/s/${encodeURIComponent(seg)}`} target="_blank" className="text-accent hover:underline">{location.origin}/s/{seg}</a>
            : <span className="text-[#c58a3a]">首页不是公开页面，打开站点首页会是 404；其他公开页面仍可通过各自地址访问</span>}
        </div>
      </div>
    </section>
  )
}
