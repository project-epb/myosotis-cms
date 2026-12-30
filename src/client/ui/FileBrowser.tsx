import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { FileText, Play, RefreshCw, Search, Upload } from 'lucide-react'
import { fileRef } from '@/shared/file-ref'
import { fileUrl, posterUrl } from '@/shared/model'
import { api, type UploadProgress } from '../api'
import { useCurrentWorkspace, wsApi } from '../store'
import { Button, Modal, Spinner, cx } from './primitives'
import { FileGridSkeleton, useLoading } from './skeletons'

export interface FileItem { id: string, name: string, mime: string, size: number, poster: boolean | null, createdAt: number, orphanSince: number | null, pages: number }
export interface FileTotal { n: number, bytes: number }
interface FileList { files: FileItem[], matched: number, total: FileTotal }
type Kind = '' | 'image' | 'other' | 'unused' | 'orphan'

const KINDS: { value: Kind, label: string, manage?: boolean }[] = [
  { value: '', label: '全部' }, { value: 'image', label: '图片' }, { value: 'other', label: '其他' },
  { value: 'unused', label: '未使用', manage: true }, { value: 'orphan', label: '孤儿', manage: true },
]
const PAGE = 60

export const formatSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`

/**
 * The body markdown for a file, by MIME type: images and players are embedded, anything else is a download link.
 * iOS screen recordings arrive as video/quicktime and must still become a player.
 */
export function fileMarkdown(f: { id: string, name: string, mime: string }) {
  const name = f.name.replace(/[[\]]/g, ''), ref = fileRef(f)
  return f.mime.startsWith('image/') ? `![${name}](${ref})`
    : f.mime.startsWith('video/') ? `::video{src="${ref}"}`
    : f.mime.startsWith('audio/') ? `::audio{src="${ref}"}`
    : `[${name}](${ref})`
}

/**
 * The workspace's files as a searchable, filterable, sortable grid, paged by 「加载更多」, with an upload button.
 * `manage` adds the housekeeping filters (未使用 / 孤儿), the orphan sweep and per-file usage counts.
 * `reloadKey` refetches from the first page when it changes; `onUpload` resolving refetches as well.
 */
export function FileBrowser({ onOpen, onUpload, manage, dense, reloadKey, onTotal, scrollClassName, images, single }: {
  onOpen: (f: FileItem) => void
  onUpload: (files: File[], onProgress: (p: UploadProgress) => void) => Promise<unknown>
  manage?: boolean
  /** Smaller cards, for the picker modal on a phone. */
  dense?: boolean
  reloadKey?: unknown
  onTotal?: (t: FileTotal) => void
  /** Wraps the grid and paging in a scroll area (the picker), instead of letting them flow with the page. */
  scrollClassName?: string
  /** Offers images only. */
  images?: boolean
  /** Takes one file at a time to upload. */
  single?: boolean
}) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kind>(images ? 'image' : '')
  const [sort, setSort] = useState('new')
  const [data, setData] = useState<FileList | null>(null)
  const fileLoad = useLoading(!data)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // Opening /files directly renders before the workspaces have loaded; fetch once there is one (and again on a switch).
  const wsId = useCurrentWorkspace()?.id
  const totalCb = useRef(onTotal)
  totalCb.current = onTotal

  const load = useCallback(async (offset = 0) => {
    if (!wsId) return
    const params = new URLSearchParams({ q, kind, sort, offset: String(offset), limit: String(PAGE) })
    const res = await api<FileList>(wsApi(`/files?${params}`))
    setData(prev => offset && prev ? { ...res, files: [...prev.files, ...res.files] } : res)
    totalCb.current?.(res.total)
  }, [q, kind, sort, wsId])
  useEffect(() => { const t = setTimeout(() => void load(0), q ? 250 : 0); return () => clearTimeout(t) }, [load, q, reloadKey])

  const upload = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    setError('')
    try { await onUpload(files, setProgress) } catch (e) { setError(`上传失败：${e instanceof Error ? e.message : '请再试一次'}`) } finally { setBusy(false); setProgress(null); void load(0) }
  }

  const grid: ReactNode = (
    <>
      {fileLoad.skeleton && <FileGridSkeleton />}
      <div className={cx('grid gap-3', dense ? 'grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] max-sm:gap-2' : 'grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]', fileLoad.reveal)}>
        {data?.files.map(f => (
          <button key={f.id} onClick={() => onOpen(f)} title={f.name} className="text-left rounded-lg border border-line bg-surface overflow-hidden hover:border-line-strong hover:shadow-sm transition">
            <div className="relative aspect-square bg-sunken flex items-center justify-center overflow-hidden">
              {f.mime.startsWith('image/') ? <img src={fileUrl(f.id, 320)} loading="lazy" alt="" className="w-full h-full object-cover" />
                : f.mime.startsWith('video/') ? (
                  <>
                    {f.poster ? <img src={posterUrl(f.id)} loading="lazy" alt="" className="w-full h-full object-cover" />
                      // The start fragment makes iOS Safari paint the first frame instead of nothing.
                      : <video src={`${fileUrl(f.id)}#t=0.001`} muted playsInline preload="metadata" className="w-full h-full object-cover pointer-events-none" />}
                    <span className="absolute inset-0 m-auto size-9 rounded-full bg-black/50 text-white flex items-center justify-center"><Play size={16} className="ml-0.5" fill="currentColor" /></span>
                  </>
                )
                : <FileText size={28} className="text-muted" />}
            </div>
            <div className="px-2 py-1.5">
              <div className="text-xs truncate">{f.name}</div>
              <div className="text-[11px] text-muted flex justify-between">
                <span>{formatSize(f.size)}</span>
                {manage && <span className={cx(!f.pages && 'text-[#c58a3a]')}>{f.pages ? `${f.pages} 个页面` : '未使用'}</span>}
              </div>
            </div>
          </button>
        ))}
      </div>
      {data && !data.files.length && <div className="text-sm text-muted py-6">没有文件</div>}
      {data && data.files.length < data.matched && <div className="mt-4"><Button variant="outline" onClick={() => void load(data.files.length)}>加载更多（还有 {data.matched - data.files.length} 个）</Button></div>}
    </>
  )

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-sunken flex-1 min-w-48 max-w-80">
          <Search size={14} className="text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="按文件名搜索" className="flex-1 min-w-0 bg-transparent outline-none text-sm" />
        </div>
        <div className="inline-flex rounded-md bg-sunken p-0.5">
          {KINDS.filter(k => images ? k.value === 'image' : manage || !k.manage).map(k => (
            <button key={k.value} onClick={() => setKind(k.value)} className={cx('h-7 px-2.5 rounded text-xs', kind === k.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>{k.label}</button>
          ))}
        </div>
        <select value={sort} onChange={e => setSort(e.target.value)} className="h-8 rounded-md bg-sunken px-2 text-sm outline-none">
          <option value="new">最新上传</option><option value="old">最早上传</option><option value="big">最大</option><option value="name">文件名</option>
        </select>
        {manage && kind === 'orphan' && <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); await api('/api/orphans/sweep', { body: {} }); await load(0); setBusy(false) }}><RefreshCw size={13} /> 立即扫描</Button>}
        <Button size="sm" variant="solid" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner /> : <Upload size={14} />} {progress ? `正在上传 ${progress.of > 1 ? `${progress.at} / ${progress.of}` : `${Math.round(progress.part * 100)}%`}` : '上传'}</Button>
        <input ref={input} type="file" accept={images ? 'image/*' : undefined} multiple={!single} hidden onChange={e => { void upload([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>
      {error && <p role="alert" className="-mt-2 mb-3 text-xs text-danger">{error}</p>}
      {scrollClassName ? <div className={scrollClassName}>{grid}</div> : grid}
    </>
  )
}

/**
 * The editor's 「图片 / 文件」 picker: clicking a file picks it; uploaded files are handed to `onUpload`, which
 * inserts them once stored (the server answers an identical upload with the file it already has).
 */
export function FilePicker({ open, onClose, onPick, onUpload, images, single, title = images ? '插入图片' : '插入图片 / 文件' }: {
  open: boolean
  title?: string
  /** Offers images only. */
  images?: boolean
  /** Takes one file at a time to upload. */
  single?: boolean
  onClose: () => void
  onPick: (f: FileItem) => void
  onUpload: (files: File[]) => Promise<unknown>
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} wide top>
      <div className="px-5 max-sm:px-3 pb-4 pt-1">
        <FileBrowser onOpen={onPick} onUpload={onUpload} images={images} single={single} dense scrollClassName="max-h-[60dvh] max-sm:max-h-[calc(100dvh-11rem)] overflow-y-auto overscroll-contain scroll-thin -mx-1 px-1 pb-1" />
      </div>
    </Modal>
  )
}
