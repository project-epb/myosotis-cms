import { useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { api } from '../api'
import { useMe } from '../me'
import { Button, ConfirmModal, Spinner, cx, formatTime } from './primitives'

export interface ShareLink {
  token: string, createdAt: number, contents: boolean, subpages: boolean, expiresAt: number | null
  /** The name of whoever the link stands for; null on links older than its settings. */
  grantedBy: string | null
}
interface Scope { contents: { id: string, title: string, as: 'page' | 'card' | 'rows' | 'all' }[], subpages: number, closed: number }
const AS = { page: '', card: '卡片', rows: '视图里的条目', all: '组件能读到全部条目' }

const shareUrl = (token: string) => `${location.origin}/share/${token}`

export function CopyButton({ text, label = '复制', copied: init = false, variant = 'solid', autoFocus }: { text: string, label?: string, copied?: boolean, variant?: 'solid' | 'ghost', autoFocus?: boolean }) {
  const [copied, setCopied] = useState(init)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button size="sm" variant={variant} autoFocus={autoFocus} className="shrink-0" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>
      {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? '已复制' : label}
    </Button>
  )
}

/** An address to copy: all of it is there to select, however little fits. */
export const AddressField = ({ value }: { value: string }) => (
  <input readOnly value={value} aria-label="网址" onFocus={e => e.target.select()} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-sunken px-2 font-mono text-xs text-ink-soft outline-none focus:border-accent" />
)

function Row({ title, note, control, children }: { title: string, note: ReactNode, control: (label: string) => ReactNode, children?: ReactNode }) {
  return (
    <div className="py-2.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px]">{title}</div>
          <div className="text-xs text-muted mt-0.5">{note}</div>
        </div>
        {control(title)}
      </div>
      {children}
    </div>
  )
}

const DAY = 86_400_000
/** As a datetime-local input writes a moment. */
const localInput = (ms: number) => formatTime(ms).replace(' ', 'T')

/** When a link stops working: a few usual spans, or a moment from the calendar. */
function Expiry({ label, at, disabled, onChange }: { label: string, at: number | null, disabled: boolean, onChange: (at: number | null) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const pick = (v: string) => {
    if (v === 'custom') { setPicked(localInput(at ?? Date.now() + 7 * DAY)); return }
    setPicked(null)
    onChange(v === 'never' ? null : Date.now() + Number(v) * DAY)
  }
  const chosen = picked ? new Date(picked).getTime() : NaN
  return (
    <div className="flex max-w-80 flex-wrap items-center justify-end gap-1.5">
      <select aria-label={label} disabled={disabled} value={picked !== null ? 'custom' : at ? 'at' : 'never'} onChange={e => pick(e.target.value)} className="h-7 rounded-md border border-line bg-surface px-1.5 text-xs outline-none focus:border-accent">
        {/* When it ends now is said beside this. */}
        {at && <option value="at" disabled>更改…</option>}
        <option value="never">永久有效</option>
        {[1, 7, 30].map(d => <option key={d} value={d}>{d} 天后</option>)}
        <option value="custom">选择时间…</option>
      </select>
      {picked !== null && <>
        <input type="datetime-local" aria-label="失效时间" value={picked} min={localInput(Date.now())} onChange={e => setPicked(e.target.value)} className="h-7 rounded-md border border-line bg-surface px-1.5 text-xs outline-none focus:border-accent" />
        {/* Not saved while typing: a half-written date is a date too. */}
        <Button size="sm" variant="solid" disabled={disabled || !(chosen > Date.now())} onClick={() => { onChange(chosen); setPicked(null) }}>确定</Button>
        <Button size="sm" onClick={() => setPicked(null)}>取消</Button>
      </>}
    </div>
  )
}

/** One share link: copy it, see how far it reaches, and change or revoke it once unfolded. */
export function ShareLinkCard({ link, page, heading, fresh, onChange, onRevoked }: {
  link: ShareLink, page: { id: string, kind: string }
  /** Above the address, where links to several pages are listed. */
  heading?: ReactNode
  /** Just made and copied: starts unfolded. */
  fresh?: boolean
  onChange: (l: ShareLink) => void, onRevoked: () => void
}) {
  const me = useMe()
  const [open, setOpen] = useState(!!fresh)
  const [scope, setScope] = useState<Scope | null>(null)
  const [listing, setListing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revoking, setRevoking] = useState(false)
  useEffect(() => { if (open && !scope) void api<Scope>(`/api/pages/${page.id}/share-scope`).then(setScope, e => setError(e instanceof Error ? e.message : '读取失败')) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const collection = page.kind === 'collection'

  const change = async (patch: { contents?: boolean, subpages?: boolean, expiresAt?: number | null }) => {
    setBusy(true)
    setError('')
    try { onChange(await api<ShareLink>(`/api/shares/${link.token}`, { method: 'PATCH', body: { contents: link.contents, subpages: link.subpages, ...patch } })) }
    catch (e) { setError(e instanceof Error ? e.message : '保存失败') }
    finally { setBusy(false) }
  }
  const check = (key: 'contents' | 'subpages') => (label: string) => (
    <input type="checkbox" aria-label={label} disabled={busy} checked={link[key]} onChange={e => void change({ [key]: e.target.checked })} className="mt-1 size-4 accent-[var(--myo-accent)]" />
  )
  const reach = [link.contents && '显示的内容', link.subpages && (collection ? '每个条目' : '子页面')].filter(Boolean).join('和')
  const other = link.grantedBy && link.grantedBy !== me?.name ? link.grantedBy : null

  return (
    <div className="rounded-lg border border-line px-3 py-2.5">
      {heading && <div className="mb-2 text-sm">{heading}</div>}
      <div className="flex items-center gap-2">
        <AddressField value={shareUrl(link.token)} />
        <CopyButton text={shareUrl(link.token)} copied={fresh} />
      </div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1.5 flex w-full items-center gap-2 text-left text-xs text-muted hover:text-ink">
        <span className="min-w-0 flex-1">{reach ? `包含${reach}` : '只有这一页'} · {link.expiresAt ? `${formatTime(link.expiresAt)} 失效` : '永久有效'}{other && ` · 由 ${other} 分享`}</span>
        {busy && <Spinner />}
        <span className="inline-flex shrink-0 items-center gap-0.5">设置 <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} /></span>
      </button>
      {open && (
        <div className="mt-2 divide-y divide-line border-t border-line">
          <Row title="包含页面里显示的内容" control={check('contents')}
            note={<>{collection ? '集合的条目和它们的属性' : '主题、组件、嵌入的页面和集合'}{scope && scope.contents.length > 0 && <>，其中 {scope.contents.length} 个没有公开 <button type="button" onClick={() => setListing(!listing)} className="text-accent hover:underline">{listing ? '收起' : '查看'}</button></>}</>}>
            {listing && scope && (
              <ul className="mt-1.5 max-h-36 overflow-y-auto rounded-md bg-sunken px-2.5 py-1.5 text-xs text-ink-soft space-y-1">
                {scope.contents.map(p => <li key={p.id} className="flex gap-2"><span className="truncate">{p.title || '未命名'}</span>{AS[p.as] && <span className={cx('shrink-0', p.as === 'all' ? 'text-danger' : 'text-muted')}>{AS[p.as]}</span>}</li>)}
              </ul>
            )}
          </Row>
          <Row title={collection ? '可以打开每个条目' : '包含子页面'} control={check('subpages')}
            note={!scope ? '正在统计…' : <>{scope.subpages ? `能打开 ${scope.subpages} 个下级页面` : '现在没有能打开的下级页面，以后新建的也会包含'}{scope.closed > 0 && `；${scope.closed} 个单独设为不公开的除外，连同它们的下级`}</>} />
          <Row title="有效期" note={link.expiresAt ? `${formatTime(link.expiresAt)} 失效` : '撤销之前一直有效'} control={label => <Expiry label={label} at={link.expiresAt} disabled={busy} onChange={at => void change({ expiresAt: at })} />} />
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-muted">创建于 {formatTime(link.createdAt)}</span>
            <Button size="sm" variant="danger" onClick={() => setRevoking(true)}>撤销链接</Button>
          </div>
        </div>
      )}
      {error && <p className="mt-1.5 text-xs text-danger">{error}</p>}
      <ConfirmModal open={revoking} title="撤销这条链接？" confirmLabel="撤销" onClose={() => setRevoking(false)}
        onConfirm={async () => { await api(`/api/shares/${link.token}`, { method: 'DELETE' }); onRevoked() }}>
        拿到它的人马上就打不开了。以后再分享会是一个新的网址，这一个不能恢复。
      </ConfirmModal>
    </div>
  )
}
