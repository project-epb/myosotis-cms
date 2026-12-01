import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Copy, ExternalLink, FileText, Play, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react'
import { ApiError, api, uploadFile } from '../api'
import { wsApi } from '../store'
import { Button, IconButton, Modal, Spinner, cx, formatTime } from './primitives'
import { FileGridSkeleton, useLoading } from './skeletons'

interface FileItem { id: string, name: string, mime: string, size: number, createdAt: number, orphanSince: number | null, pages: number }
interface FileList { files: FileItem[], matched: number, total: { n: number, bytes: number } }
interface Usage { file: FileItem, pages: { id: string, title: string }[], inHistory: boolean }
type Kind = '' | 'image' | 'other' | 'unused' | 'orphan'

const KINDS: { value: Kind, label: string }[] = [
  { value: '', label: '全部' }, { value: 'image', label: '图片' }, { value: 'other', label: '其他' },
  { value: 'unused', label: '未使用' }, { value: 'orphan', label: '孤儿' },
]
const PAGE = 60

export const formatSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`
const snippet = (f: FileItem) => f.mime.startsWith('image/') ? `![](file:${f.id})`
  : f.mime.startsWith('video/') ? `::video{src="file:${f.id}"}`
  : f.mime.startsWith('audio/') ? `::audio{src="file:${f.id}"}`
  : `[${f.name.replace(/[[\]]/g, '')}](file:${f.id})`

export function FilesPage() {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kind>('')
  const [sort, setSort] = useState('new')
  const [data, setData] = useState<FileList | null>(null)
  const fileLoad = useLoading(!data)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<FileItem | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async (offset = 0) => {
    const params = new URLSearchParams({ q, kind, sort, offset: String(offset), limit: String(PAGE) })
    const res = await api<FileList>(wsApi(`/files?${params}`))
    setData(prev => offset && prev ? { ...res, files: [...prev.files, ...res.files] } : res)
  }, [q, kind, sort])
  useEffect(() => { const t = setTimeout(() => void load(0), q ? 250 : 0); return () => clearTimeout(t) }, [load, q])

  const upload = async (files: File[]) => {
    setBusy(true)
    try { for (const f of files) await uploadFile(f) } finally { setBusy(false); void load(0) }
  }

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      <div className="flex flex-wrap items-end gap-3 mb-1">
        <h1 className="font-serif text-2xl font-semibold tracking-wide mr-auto">文件</h1>
        {data && <span className="text-xs text-muted">共 {data.total.n} 个 · {formatSize(data.total.bytes)}</span>}
      </div>
      <p className="text-[13px] text-muted mb-5">「未使用」指当前没有页面在用，历史版本可能还引用着；「孤儿」指连历史版本都不再引用，可以放心删除。</p>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-sunken flex-1 min-w-48 max-w-80">
          <Search size={14} className="text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="按文件名搜索" className="flex-1 min-w-0 bg-transparent outline-none text-sm" />
        </div>
        <div className="inline-flex rounded-md bg-sunken p-0.5">
          {KINDS.map(k => (
            <button key={k.value} onClick={() => setKind(k.value)} className={cx('h-7 px-2.5 rounded text-xs', kind === k.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>{k.label}</button>
          ))}
        </div>
        <select value={sort} onChange={e => setSort(e.target.value)} className="h-8 rounded-md bg-sunken px-2 text-sm outline-none">
          <option value="new">最新上传</option><option value="old">最早上传</option><option value="big">最大</option><option value="name">文件名</option>
        </select>
        {kind === 'orphan' && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); await api('/api/orphans/sweep', { body: {} }); await load(0); setBusy(false) }}><RefreshCw size={13} /> 立即扫描</Button>}
        <Button size="sm" variant="solid" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner /> : <Upload size={14} />} 上传</Button>
        <input ref={input} type="file" multiple hidden onChange={e => { void upload([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>

      {fileLoad.skeleton && <FileGridSkeleton />}
      <div className={cx('grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3', fileLoad.reveal)}>
        {data?.files.map(f => (
          <button key={f.id} onClick={() => setOpen(f)} className="text-left rounded-lg border border-line bg-surface overflow-hidden hover:border-line-strong hover:shadow-sm transition">
            <div className="relative aspect-square bg-sunken flex items-center justify-center overflow-hidden">
              {f.mime.startsWith('image/') ? <img src={`/files/${f.id}?w=320`} loading="lazy" alt="" className="w-full h-full object-cover" />
                : f.mime.startsWith('video/') ? (
                  <>
                    {/* The start fragment makes iOS Safari paint the first frame instead of nothing. */}
                    <video src={`/files/${f.id}#t=0.001`} muted playsInline preload="metadata" className="w-full h-full object-cover pointer-events-none" />
                    <span className="absolute inset-0 m-auto size-9 rounded-full bg-black/50 text-white flex items-center justify-center"><Play size={16} className="ml-0.5" fill="currentColor" /></span>
                  </>
                )
                : <FileText size={28} className="text-muted" />}
            </div>
            <div className="px-2 py-1.5">
              <div className="text-xs truncate">{f.name}</div>
              <div className="text-[11px] text-muted flex justify-between"><span>{formatSize(f.size)}</span><span className={cx(!f.pages && 'text-[#c58a3a]')}>{f.pages ? `${f.pages} 个页面` : '未使用'}</span></div>
            </div>
          </button>
        ))}
      </div>
      {data && !data.files.length && <div className="text-sm text-muted py-6">没有文件</div>}
      {data && data.files.length < data.matched && <div className="mt-4"><Button variant="outline" onClick={() => void load(data.files.length)}>加载更多（还有 {data.matched - data.files.length} 个）</Button></div>}

      <FileDetail file={open} onClose={() => setOpen(null)} onChanged={() => void load(0)} />
    </div>
  )
}

function FileDetail({ file, onClose, onChanged }: { file: FileItem | null, onClose: () => void, onChanged: () => void }) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState<{ id: string, title: string }[] | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    // On close, keep everything as it was: the modal still shows it during its exit animation.
    if (!file) return
    setUsage(null); setConfirm(null); setError(''); setCopied(false)
    setName(file.name)
    void api<Usage>(wsApi(`/files/${file.id}/usage`)).then(setUsage)
  }, [file])
  // The last file shown, so the closing modal keeps its content (and handlers) while it animates out.
  const last = useRef(file)
  if (file) last.current = file
  const shown = last.current
  if (!shown) return null

  const rename = async () => {
    if (name.trim() === shown.name || !name.trim()) return
    try { await api(wsApi(`/files/${shown.id}`), { method: 'PATCH', body: { name } }); onChanged() } catch (e) { setError(e instanceof Error ? e.message : '改名失败') }
  }
  const remove = async (force: boolean) => {
    try {
      await api(wsApi(`/files/${shown.id}${force ? '?force=1' : ''}`), { method: 'DELETE' })
      onClose(); onChanged()
    } catch (e) {
      const pages = e instanceof ApiError && e.status === 409 ? (e.body as { pages?: { id: string, title: string }[] })?.pages : null
      if (pages) setConfirm(pages)
      else setError(e instanceof Error ? e.message : '删除失败')
    }
  }
  return (
    <Modal open={!!file} onClose={onClose} wide closeButton={false}>
      <div className="grid sm:grid-cols-[1fr_18rem] max-h-[85dvh] overflow-y-auto">
        <div className="bg-sunken flex items-center justify-center min-h-48 p-3">
          {shown.mime.startsWith('image/') ? <img src={`/files/${shown.id}?w=1600`} alt="" className="max-h-[60dvh] max-sm:max-h-[40dvh] max-w-full object-contain rounded" />
            : shown.mime.startsWith('video/') ? <video key={shown.id} src={`/files/${shown.id}#t=0.001`} controls playsInline preload="metadata" className="max-h-[60dvh] max-sm:max-h-[40dvh] max-w-full rounded" />
            : shown.mime.startsWith('audio/') ? <audio key={shown.id} src={`/files/${shown.id}`} controls preload="metadata" className="w-full" />
            : <FileText size={48} className="text-muted" />}
        </div>
        <div className="p-4 space-y-3 text-sm">
          <div className="flex items-center gap-1">
            <input value={name} onChange={e => setName(e.target.value)} onBlur={() => void rename()} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              className="flex-1 min-w-0 h-8 rounded-md bg-sunken px-2.5 outline-none" title="文件名" />
            <IconButton aria-label="关闭" title="关闭 (Esc)" onClick={onClose} className="size-8 shrink-0"><X size={16} /></IconButton>
          </div>
          <div className="text-xs text-muted space-y-0.5">
            <div>{shown.mime} · {formatSize(shown.size)}</div>
            <div>上传于 {formatTime(shown.createdAt)}</div>
            <div className="font-mono break-all">file:{shown.id}</div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(snippet(shown)); setCopied(true) }}><Copy size={13} /> {copied ? '已复制' : '复制插入代码'}</Button>
            <a href={`/files/${shown.id}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-line text-[13px] hover:bg-sunken"><ExternalLink size={13} /> 打开</a>
          </div>
          <div>
            <div className="text-xs text-muted mb-1">使用中的页面</div>
            {!usage && <Spinner />}
            {usage && !usage.pages.length && <div className="text-xs text-muted">{usage.inHistory ? '当前没有页面使用，只在历史版本里出现过' : '没有任何页面引用'}</div>}
            <ul className="space-y-0.5">
              {usage?.pages.map(p => <li key={p.id}><Link to={`/p/${p.id}`} onClick={onClose} className="text-accent hover:underline">{p.title || '未命名'}</Link></li>)}
            </ul>
          </div>
          {confirm
            ? (
              <div className="rounded-md border border-danger/40 bg-danger/5 p-2.5 space-y-2">
                <div className="text-xs">这些页面还在使用它，删除后会显示为失效的图片或链接：{confirm.map(p => p.title || '未命名').join('、')}</div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setConfirm(null)}>取消</Button>
                  <Button size="sm" variant="solid" className="bg-danger" onClick={() => void remove(true)}>仍然删除</Button>
                </div>
              </div>
            )
            : <Button size="sm" variant="danger" onClick={() => void remove(false)}><Trash2 size={13} /> 删除文件</Button>}
          {error && <div className="text-xs text-danger">{error}</div>}
        </div>
      </div>
    </Modal>
  )
}
