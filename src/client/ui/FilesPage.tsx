import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Copy, ExternalLink, FileText, Trash2, X } from 'lucide-react'
import { ApiError, api, failedText, uploadFiles } from '../api'
import { wsApi } from '../store'
import { Button, IconButton, Modal, Spinner, formatTime } from './primitives'
import { ImageViewer, type ImageView } from './ImageViewer'
import { fileRef } from '@/shared/file-ref'
import { fileUrl, posterUrl } from '@/shared/model'
import { FileBrowser, fileMarkdown, formatSize, type FileItem, type FileTotal } from './FileBrowser'

interface Usage { file: FileItem, pages: { id: string, title: string }[], inHistory: boolean }

export function FilesPage() {
  const [total, setTotal] = useState<FileTotal | null>(null)
  const [open, setOpen] = useState<FileItem | null>(null)
  const [reload, setReload] = useState(0)

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      <div className="flex flex-wrap items-end gap-3 mb-1">
        <h1 className="font-serif text-2xl font-semibold tracking-wide mr-auto">文件</h1>
        {total && <span className="text-xs text-muted">共 {total.n} 个 · {formatSize(total.bytes)}</span>}
      </div>
      <p className="text-[13px] text-muted mb-5">「未使用」指当前没有页面在用，历史版本可能还引用着；「孤儿」指连历史版本都不再引用，可以放心删除。</p>

      <FileBrowser manage onOpen={setOpen} onTotal={setTotal} reloadKey={reload}
        onUpload={async (files, onProgress) => { const { failed } = await uploadFiles(files, onProgress); if (failed.length) throw new Error(failedText(failed)) }} />

      <FileDetail file={open} onClose={() => setOpen(null)} onChanged={() => setReload(n => n + 1)} />
    </div>
  )
}

function FileDetail({ file, onClose, onChanged }: { file: FileItem | null, onClose: () => void, onChanged: () => void }) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState<{ id: string, title: string }[] | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [view, setView] = useState<ImageView | null>(null)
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
    <>
    <Modal open={!!file} onClose={onClose} wide closeButton={false}>
      <div className="grid sm:grid-cols-[1fr_18rem] max-h-[85dvh] overflow-y-auto">
        <div className="bg-sunken flex items-center justify-center min-h-48 p-3">
          {shown.mime.startsWith('image/') ? (
              <button aria-label="查看大图" title="查看大图" className="max-w-full cursor-zoom-in"
                onClick={() => setView({ images: [{ thumb: fileUrl(shown.id, 1600), full: fileUrl(shown.id), alt: '', id: shown.id }], index: 0 })}>
                <img src={fileUrl(shown.id, 1600)} alt="" className="max-h-[60dvh] max-sm:max-h-[40dvh] max-w-full object-contain rounded" />
              </button>
            )
            : shown.mime.startsWith('video/') ? <video key={shown.id} {...(shown.poster ? { src: fileUrl(shown.id), poster: posterUrl(shown.id) } : { src: `${fileUrl(shown.id)}#t=0.001` })} controls playsInline preload="metadata" className="max-h-[60dvh] max-sm:max-h-[40dvh] max-w-full rounded" />
            : shown.mime.startsWith('audio/') ? <audio key={shown.id} src={fileUrl(shown.id)} controls preload="metadata" className="w-full" />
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
            <div className="font-mono break-all">{fileRef(shown)}</div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(fileMarkdown(shown)); setCopied(true) }}><Copy size={13} /> {copied ? '已复制' : '复制插入代码'}</Button>
            <a href={fileUrl(shown.id)} target="_blank" rel="noopener" className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-line text-[13px] hover:bg-sunken"><ExternalLink size={13} /> 打开</a>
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
    <ImageViewer view={view} onClose={() => setView(null)} onLeave={onClose} />
    </>
  )
}
