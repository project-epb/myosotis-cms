import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { FileArchive, FileCode, FolderOpen, Search } from 'lucide-react'
import { api, ApiError } from '../../api'
import { refreshTree, useNode, wsApi } from '../../store'
import type { BundleFile, BundlePage } from '@/shared/notion/html'
import { contentModelOf, type CollectionSchema } from '@/shared/model'
import { Button, Spinner, cx } from '../primitives'
import { PagePicker } from '../PagePicker'

const BATCH = 25

/** Where imports can come from. A new source is one more entry here and its own reading step in `read`. */
const SOURCES = [
  { id: 'myosotis', label: 'Myosotis', hint: '页面菜单里「导出…」得到的 zip' },
  { id: 'notion', label: 'Notion', hint: 'HTML 导出的 zip' },
  { id: 'wordpress', label: 'WordPress', hint: 'WXR 导出文件' },
] as const
type SourceId = typeof SOURCES[number]['id']

/** A converted export, whatever its source: the bundle, where its files' bytes are, and what to tell the person. */
interface Prepared {
  name: string
  pages: BundlePage[]
  files: BundleFile[]
  /** The bytes of a bundle file, by its path. */
  blob: (path: string) => Blob
  summary: string
  notes: string[]
  /** The pages under new ids, given what the uploaded files are called now; without it they get them here. */
  asNew?: (fileIds: Record<string, string>) => BundlePage[]
}

interface Check { existing: string[], collections: Record<string, CollectionSchema> }

type Stage =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'ready', prepared: Prepared }
  | { kind: 'running', step: string }
  | { kind: 'done', prepared: Prepared, created: number, updated: number, unchanged: number, root: string | null }
  | { kind: 'error', message: string }

const listed = (entries: [string, number][], max = 6) =>
  entries.sort((a, b) => b[1] - a[1]).slice(0, max).map(([k, n]) => `${k} ×${n}`).join('、') + (entries.length > max ? '…' : '')
const some = (xs: string[], max = 5) => xs.slice(0, max).join('、') + (xs.length > max ? '…' : '')

async function readNotion(file: File): Promise<Prepared> {
  // Loaded on demand: the HTML parser is large and only this tab needs it.
  const [{ readExportZip }, { convertNotionHtml }] = await Promise.all([import('@/shared/notion/zip'), import('@/shared/notion/html')])
  const files = readExportZip(new Uint8Array(await file.arrayBuffer()))
  const { pages, files: bundleFiles, report } = convertNotionHtml(files)
  const placeholders = Object.entries(report.placeholders)
  return {
    name: file.name, pages, files: bundleFiles,
    blob: path => new Blob([files.get(path)! as BlobPart]),
    summary: `${report.pages} 个页面（其中 ${report.collections} 个集合），${report.files} 个文件`,
    notes: [
      placeholders.length ? `暂不支持、保留为占位的内容：${listed(placeholders, 99)}` : '',
      report.droppedProps.length ? `未导入的数据库属性：${report.droppedProps.join('、')}` : '',
      report.missingFiles.length ? `导出里缺少的文件 ${report.missingFiles.length} 个：${some(report.missingFiles)}` : '',
      report.externalLinks ? `${report.externalLinks} 处链接指向导出以外的 Notion 页面，保留为 notion.so 链接` : '',
      report.csvOnlyRows ? `${report.csvOnlyRows} 行只出现在 CSV 里（没有页面 id），未导入` : '',
    ].filter(Boolean),
  }
}

async function readMyosotis(file: File): Promise<Prepared> {
  const [{ readExportZip }, { asNew, readGroup }, { ulid }] = await Promise.all([import('@/shared/notion/zip'), import('@/shared/group-files'), import('ulid')])
  const zip = readExportZip(new Uint8Array(await file.arrayBuffer()))
  const { pages, files } = readGroup(zip)
  const components = pages.filter(p => contentModelOf(p.props) === 'tsx').length, collections = pages.filter(p => p.kind === 'collection').length
  return {
    name: file.name, pages, files: files.map(f => ({ key: f.id, path: f.path, name: f.name, mime: f.mime })),
    blob: path => new Blob([zip.get(path)! as BlobPart]),
    asNew: ids => asNew(pages, new Map(Object.entries(ids)), ulid),
    summary: `${pages.length} 个页面${collections ? `（其中 ${collections} 个集合）` : ''}，${files.length} 个文件`,
    notes: components ? [`其中 ${components} 个 React 组件要先通过审核才会运行`] : [],
  }
}

/** `uploads`: the files of the chosen folder, by path inside wp-content/uploads. */
async function readWordpress(file: File, uploads: Map<string, File> | null): Promise<Prepared> {
  const { convertWxr } = await import('@/shared/wordpress/convert')
  const { pages, files, report } = convertWxr(await file.text(), uploads ? new Set(uploads.keys()) : null)
  return {
    name: file.name, pages, files,
    blob: path => uploads!.get(path)!,
    summary: `${report.posts} 篇文章、${report.pages} 个页面，${report.files} 个文件`,
    notes: [
      report.missingFiles.length
        ? uploads ? `uploads 文件夹里找不到的文件 ${report.missingFiles.length} 个，保留原地址：${some(report.missingFiles)}`
          : `没有选择 uploads 文件夹，${report.missingFiles.length} 个图片和附件保留原地址`
        : '',
      report.unresolvedLinks.length ? `${report.unresolvedLinks.length} 处站内链接对应不到导入的页面，保留原地址：${some(report.unresolvedLinks)}` : '',
      Object.keys(report.shortcodes).length ? `原样保留的短代码：${listed(Object.entries(report.shortcodes).map(([k, n]) => [`[${k}]`, n]))}` : '',
      Object.keys(report.dropped).length ? `丢弃的内容：${listed(Object.entries(report.dropped))}` : '',
      Object.keys(report.unwrapped).length ? `只保留内容的容器：${listed(Object.entries(report.unwrapped))}` : '',
      Object.keys(report.skipped).length ? `未导入的类型：${listed(Object.entries(report.skipped))}` : '',
    ].filter(Boolean),
  }
}

/** A chosen folder's files by path inside uploads: the folder may be uploads itself or the wp-content above it. */
function uploadsIndex(list: FileList): Map<string, File> {
  const out = new Map<string, File>()
  for (const f of Array.from(list)) {
    const parts = f.webkitRelativePath.split('/').slice(1)
    if (parts[0] === 'uploads' && parts.length > 1) parts.shift()
    if (!/^(\.DS_Store|Thumbs\.db)$/.test(parts.at(-1) ?? '')) out.set(parts.join('/').normalize('NFC'), f)
  }
  return out
}

/**
 * Settings → 导入. The export is read and converted here in the browser; the server only sees files and pages,
 * through the same API as scripts/notion/upload.ts. `?parent=<page id>` (the page menu's 导入…) preselects the target.
 */
export function ImportTab() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [source, setSource] = useState<SourceId>('myosotis')
  const [uploads, setUploads] = useState<Map<string, File> | null>(null)
  const [parentId, setParentId] = useState<string | null>(() => params.get('parent'))
  const [picking, setPicking] = useState(false)
  const [keep, setKeepIds] = useState(false)
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const [check, setCheck] = useState<Check | null>(null)
  const [checkError, setCheckError] = useState('')
  const parent = useNode(parentId)
  // An export of Myosotis always makes new pages: the ids in it may belong to pages of another workspace here.
  const keepIds = keep && source !== 'myosotis'
  const sourceLabel = SOURCES.find(s => s.id === source)!.label
  // A preselected page of another workspace (or one since deleted) is not a target here.
  useEffect(() => { if (parentId && parent === null) setParentId(null) }, [parentId, parent])
  const busy = stage.kind === 'running' || stage.kind === 'reading'
  const fail = (e: unknown) => setStage({ kind: 'error', message: e instanceof ApiError || e instanceof Error ? e.message : String(e) })

  // Keeping ids may update pages imported before: say how many before anything is written.
  const ready = stage.kind === 'ready' ? stage.prepared : null
  useEffect(() => {
    setCheck(null); setCheckError('')
    if (!ready || !keepIds) return
    let live = true
    api<Check>(wsApi('/import/check'), { body: { ids: ready.pages.map(p => p.id) } })
      .then(c => { if (live) setCheck(c) })
      .catch(e => { if (live) setCheckError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [ready, keepIds])

  const read = async (file: File) => {
    setStage({ kind: 'reading' })
    try {
      setStage({ kind: 'ready', prepared: source === 'myosotis' ? await readMyosotis(file) : source === 'notion' ? await readNotion(file) : await readWordpress(file, uploads) })
    } catch (e) { fail(e) }
  }

  const run = async (prepared: Prepared) => {
    const step = (s: string) => setStage({ kind: 'running', step: s })
    try {
      const fileIds: Record<string, string> = {}
      let next = 0, doneFiles = 0
      const uploader = async () => {
        while (next < prepared.files.length) {
          const f = prepared.files[next++]
          const form = new FormData()
          form.append('file', new File([prepared.blob(f.path)], f.name, { type: f.mime }))
          fileIds[f.key] = (await api<{ id: string }>(wsApi('/files'), { form })).id
          step(`上传文件 ${++doneFiles}/${prepared.files.length}`)
        }
      }
      await Promise.all([uploader(), uploader(), uploader(), uploader()])
      const pages = keepIds
        ? (await import('@/shared/notion/align')).alignBundle(prepared.pages, check!.collections)
        : prepared.asNew ? prepared.asNew(fileIds) : (await import('@/shared/notion/fresh')).freshIds(prepared.pages)
      const ids = pages.map(p => p.id)
      const counts = { created: 0, updated: 0, unchanged: 0 }
      for (let i = 0; i < pages.length; i += BATCH) {
        step(`写入页面 ${Math.min(i + BATCH, pages.length)}/${pages.length}`)
        const r = await api<typeof counts>(wsApi('/import'), { body: { parentId, pages: pages.slice(i, i + BATCH), fileIds, update: keepIds } })
        counts.created += r.created; counts.updated += r.updated; counts.unchanged += r.unchanged
      }
      for (let i = 0; i < ids.length; i += BATCH) {
        step(`整理链接 ${Math.min(i + BATCH, ids.length)}/${ids.length}`)
        await api(wsApi('/import/finish'), { body: { ids: ids.slice(i, i + BATCH) } })
      }
      await refreshTree()
      setStage({ kind: 'done', prepared, ...counts, root: pages.find(p => p.parentId === null)?.id ?? null })
    } catch (e) { fail(e) }
  }

  return (
    <section className="space-y-4 text-sm">
      <div className="space-y-2">
        <h3 className="text-xs text-muted">来源</h3>
        <div className="flex flex-wrap gap-2">
          {SOURCES.map(s => (
            <button key={s.id} type="button" disabled={busy || stage.kind !== 'pick'} onClick={() => setSource(s.id)}
              className={cx('rounded-lg border px-3 py-2 text-left disabled:cursor-default', s.id === source ? 'border-accent bg-sunken' : 'border-line hover:bg-sunken')}>
              <div className="text-ink">{s.label}</div>
              <div className="text-xs text-muted">{s.hint}</div>
            </button>
          ))}
        </div>
        {source === 'myosotis'
          ? <p className="text-xs text-muted leading-5">在原来的 Myosotis 里打开页面，从右上角「⋯」菜单选「导出…」，把得到的 zip 选在下面。子页面、集合、图片和附件会一起导入。</p>
          : source === 'notion'
          ? <p className="text-xs text-muted leading-5">在 Notion 页面菜单里选「导出」，格式选 <b>HTML</b>，勾选包含子页面，把下载的 zip 选在下面。</p>
          : <p className="text-xs text-muted leading-5">在 WordPress 后台「工具 → 导出」选择「所有内容」，把下载的 xml 选在下面。图片和附件不在导出里：先选择站点的 <code>wp-content/uploads</code> 文件夹（可选），没有它时正文保留原图片地址。导入期间请保持页面打开。</p>}
      </div>

      <div className="rounded-lg border border-line p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted shrink-0">导入到</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setPicking(true)}>
            <Search size={13} /> {parent ? (parent.title || '未命名') : '工作区顶层'}
          </Button>
          {parent && <Button size="sm" disabled={busy} onClick={() => setParentId(null)}>改为顶层</Button>}
          <PagePicker open={picking} onClose={() => setPicking(false)} title="导入到哪个页面下" placeholder="搜索这个工作区的页面…"
            onPick={id => { setPicking(false); setParentId(id) }} />
        </div>
        {source !== 'myosotis' && <label className="flex items-start gap-1.5">
          <input type="checkbox" disabled={busy} checked={keepIds} onChange={e => setKeepIds(e.target.checked)} className="accent-[var(--myo-accent)] mt-1" />
          <span>
            沿用 {sourceLabel} 的 id，更新之前导入过的页面
            <span className="block text-xs text-muted leading-5">
              {keepIds
                ? `之前从 ${sourceLabel} 导入过的同一批页面会写入新版本（旧内容留在历史里，可以回滚），位置和视图不变；没导入过的页面照常新建。导入中断时，勾选后重新导入即可接着完成。`
                : '不勾选时，每次导入都新建一整套页面，不会改动已有页面。'}
            </span>
          </span>
        </label>}
      </div>

      {stage.kind === 'pick' && source !== 'wordpress' && (
        <label className="flex items-center justify-center gap-2 h-20 rounded-lg border border-dashed border-line-strong hover:bg-sunken cursor-pointer text-ink">
          <FileArchive size={16} /> 选择 zip 文件
          <input type="file" accept=".zip,application/zip" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
        </label>
      )}
      {stage.kind === 'pick' && source === 'wordpress' && <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-line hover:bg-sunken cursor-pointer text-ink text-xs">
            <FolderOpen size={13} /> {uploads ? '重新选择 uploads 文件夹' : '选择 uploads 文件夹（可选）'}
            <input type="file" webkitdirectory="" className="hidden" onChange={e => { const l = e.target.files; if (l?.length) setUploads(uploadsIndex(l)); e.target.value = '' }} />
          </label>
          {uploads && <span className="text-xs text-muted">已选择 {uploads.size} 个文件</span>}
          {uploads && <Button size="sm" onClick={() => setUploads(null)}>不使用</Button>}
        </div>
        <label className="flex items-center justify-center gap-2 h-20 rounded-lg border border-dashed border-line-strong hover:bg-sunken cursor-pointer text-ink">
          <FileCode size={16} /> 选择 WXR 导出文件（.xml）
          <input type="file" accept=".xml,application/xml,text/xml" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
        </label>
      </div>}
      {stage.kind === 'reading' && <p className="flex items-center gap-2 text-ink-soft"><Spinner /> 正在读取导出…</p>}
      {stage.kind === 'ready' && <>
        <p className="text-ink">{stage.prepared.name}</p>
        <Report prepared={stage.prepared} />
        {keepIds && (checkError
          ? <p className="text-danger">{checkError}</p>
          : <p className="text-ink-soft">{check ? `将更新 ${check.existing.length} 个已有页面，新建 ${stage.prepared.pages.length - check.existing.length} 个。` : <Spinner />}</p>)}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>重新选择</Button>
          <Button variant="solid" disabled={keepIds && !check} onClick={() => void run(stage.prepared)}>导入</Button>
        </div>
      </>}
      {stage.kind === 'running' && <p className="flex items-center gap-2 text-ink-soft"><Spinner /> {stage.step}</p>}
      {stage.kind === 'done' && <>
        <p className="text-ink">导入完成：新建 {stage.created} 个页面{stage.updated ? `，更新 ${stage.updated} 个` : ''}{stage.unchanged ? `，${stage.unchanged} 个没有变化` : ''}。</p>
        <Report prepared={stage.prepared} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>继续导入</Button>
          {stage.root && <Button variant="solid" onClick={() => navigate(`/p/${(stage as { root: string }).root}`)}>打开</Button>}
        </div>
      </>}
      {stage.kind === 'error' && <>
        <p className="text-danger">{stage.message}</p>
        <div className="flex justify-end"><Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>重新选择</Button></div>
      </>}
    </section>
  )
}

function Report({ prepared }: { prepared: Prepared }) {
  return (
    <div className="rounded-lg bg-sunken px-3 py-2 space-y-1 text-ink-soft">
      <p>{prepared.summary}</p>
      {prepared.notes.map(n => <p key={n} className="text-muted text-xs leading-5 break-all">{n}</p>)}
    </div>
  )
}
