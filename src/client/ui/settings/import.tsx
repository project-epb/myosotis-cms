import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { FileArchive, Search } from 'lucide-react'
import { api, ApiError } from '../../api'
import { refreshTree, useTree, wsApi } from '../../store'
import type { ConvertResult } from '@/shared/notion/html'
import type { CollectionSchema } from '@/shared/model'
import { Button, Spinner, cx } from '../primitives'
import { PagePicker } from '../PagePicker'

const BATCH = 25

/** Where imports can come from. A new source is one more entry here and its own reading step. */
const SOURCES = [
  { id: 'notion', label: 'Notion', hint: 'HTML 导出的 zip' },
] as const

interface Check { existing: string[], collections: Record<string, CollectionSchema> }

type Stage =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'ready', name: string, result: ConvertResult, files: Map<string, Uint8Array> }
  | { kind: 'running', step: string }
  | { kind: 'done', result: ConvertResult, created: number, updated: number, unchanged: number, root: string | null }
  | { kind: 'error', message: string }

/**
 * Settings → 导入. The export is read and converted here in the browser; the server only sees files and pages,
 * through the same API as scripts/notion/upload.ts. `?parent=<page id>` (the page menu's 导入…) preselects the target.
 */
export function ImportTab() {
  const tree = useTree()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [parentId, setParentId] = useState<string | null>(() => params.get('parent'))
  const [picking, setPicking] = useState(false)
  const [keepIds, setKeepIds] = useState(false)
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const [check, setCheck] = useState<Check | null>(null)
  const [checkError, setCheckError] = useState('')
  const parent = parentId ? tree.find(n => n.id === parentId) : undefined
  // A preselected page of another workspace (or one since deleted) is not a target here.
  useEffect(() => { if (parentId && tree.length && !parent) setParentId(null) }, [parentId, parent, tree.length])
  const busy = stage.kind === 'running' || stage.kind === 'reading'
  const fail = (e: unknown) => setStage({ kind: 'error', message: e instanceof ApiError || e instanceof Error ? e.message : String(e) })

  // Keeping Notion ids may update pages imported before: say how many before anything is written.
  const ready = stage.kind === 'ready' ? stage.result : null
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
      // Loaded on demand: the HTML parser is large and only this tab needs it.
      const [{ readExportZip }, { convertNotionHtml }] = await Promise.all([import('@/shared/notion/zip'), import('@/shared/notion/html')])
      const files = readExportZip(new Uint8Array(await file.arrayBuffer()))
      setStage({ kind: 'ready', name: file.name, result: convertNotionHtml(files), files })
    } catch (e) { fail(e) }
  }

  const run = async (result: ConvertResult, files: Map<string, Uint8Array>) => {
    const step = (s: string) => setStage({ kind: 'running', step: s })
    try {
      const pages = keepIds
        ? (await import('@/shared/notion/align')).alignBundle(result.pages, check!.collections)
        : (await import('@/shared/notion/fresh')).freshIds(result.pages)
      const ids = pages.map(p => p.id)
      const fileIds: Record<string, string> = {}
      let next = 0, doneFiles = 0
      const uploader = async () => {
        while (next < result.files.length) {
          const f = result.files[next++]
          const form = new FormData()
          form.append('file', new File([files.get(f.path)! as BlobPart], f.name, { type: f.mime }))
          fileIds[f.key] = (await api<{ id: string }>(wsApi('/files'), { form })).id
          step(`上传文件 ${++doneFiles}/${result.files.length}`)
        }
      }
      await Promise.all([uploader(), uploader(), uploader(), uploader()])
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
      setStage({ kind: 'done', result, ...counts, root: pages.find(p => p.parentId === null)?.id ?? null })
    } catch (e) { fail(e) }
  }

  return (
    <section className="space-y-4 text-sm">
      <div className="space-y-2">
        <h3 className="text-xs text-muted">来源</h3>
        <div className="flex flex-wrap gap-2">
          {SOURCES.map(s => (
            <div key={s.id} className={cx('rounded-lg border px-3 py-2', 'border-accent bg-sunken')}>
              <div className="text-ink">{s.label}</div>
              <div className="text-xs text-muted">{s.hint}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted leading-5">在 Notion 页面菜单里选「导出」，格式选 <b>HTML</b>，勾选包含子页面，把下载的 zip 选在下面。</p>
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
        <label className="flex items-start gap-1.5">
          <input type="checkbox" disabled={busy} checked={keepIds} onChange={e => setKeepIds(e.target.checked)} className="accent-[var(--accent)] mt-1" />
          <span>
            沿用 Notion id，更新之前导入过的页面
            <span className="block text-xs text-muted leading-5">
              {keepIds
                ? '之前从 Notion 导入过的同一批页面会写入新版本（旧内容留在历史里，可以回滚），位置和视图不变；没导入过的页面照常新建。'
                : '不勾选时，每次导入都新建一整套页面，不会改动已有页面。'}
            </span>
          </span>
        </label>
      </div>

      {stage.kind === 'pick' && (
        <label className="flex items-center justify-center gap-2 h-20 rounded-lg border border-dashed border-line-strong hover:bg-sunken cursor-pointer text-ink">
          <FileArchive size={16} /> 选择 zip 文件
          <input type="file" accept=".zip,application/zip" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
        </label>
      )}
      {stage.kind === 'reading' && <p className="flex items-center gap-2 text-ink-soft"><Spinner /> 正在读取导出…</p>}
      {stage.kind === 'ready' && <>
        <p className="text-ink">{stage.name}</p>
        <Report result={stage.result} />
        {keepIds && (checkError
          ? <p className="text-danger">{checkError}</p>
          : <p className="text-ink-soft">{check ? `将更新 ${check.existing.length} 个已有页面，新建 ${stage.result.pages.length - check.existing.length} 个。` : <Spinner />}</p>)}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>重新选择</Button>
          <Button variant="solid" disabled={keepIds && !check} onClick={() => void run(stage.result, stage.files)}>导入</Button>
        </div>
      </>}
      {stage.kind === 'running' && <p className="flex items-center gap-2 text-ink-soft"><Spinner /> {stage.step}</p>}
      {stage.kind === 'done' && <>
        <p className="text-ink">导入完成：新建 {stage.created} 个页面{stage.updated ? `，更新 ${stage.updated} 个` : ''}{stage.unchanged ? `，${stage.unchanged} 个没有变化` : ''}。</p>
        <Report result={stage.result} />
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

function Report({ result: { report } }: { result: ConvertResult }) {
  const placeholders = Object.entries(report.placeholders)
  const notes = [
    placeholders.length ? `暂不支持、保留为占位的内容：${placeholders.map(([k, n]) => `${k} ×${n}`).join('、')}` : '',
    report.droppedProps.length ? `未导入的数据库属性：${report.droppedProps.join('、')}` : '',
    report.missingFiles.length ? `导出里缺少的文件 ${report.missingFiles.length} 个：${report.missingFiles.slice(0, 5).join('、')}${report.missingFiles.length > 5 ? '…' : ''}` : '',
    report.externalLinks ? `${report.externalLinks} 处链接指向导出以外的 Notion 页面，保留为 notion.so 链接` : '',
    report.csvOnlyRows ? `${report.csvOnlyRows} 行只出现在 CSV 里（没有页面 id），未导入` : '',
  ].filter(Boolean)
  return (
    <div className="rounded-lg bg-sunken px-3 py-2 space-y-1 text-ink-soft">
      <p>{report.pages} 个页面（其中 {report.collections} 个集合），{report.files} 个文件</p>
      {notes.map(n => <p key={n} className="text-muted text-xs leading-5">{n}</p>)}
    </div>
  )
}
