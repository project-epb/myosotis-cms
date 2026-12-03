import { useState } from 'react'
import { useNavigate } from 'react-router'
import { FileArchive } from 'lucide-react'
import { api, ApiError } from '../api'
import { currentWorkspace, refreshTree } from '../store'
import type { ConvertResult } from '@/shared/notion/html'
import type { CollectionSchema } from '@/shared/model'
import { Button, Modal, Spinner } from './primitives'

const BATCH = 25

type Stage =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'ready', name: string, result: ConvertResult, files: Map<string, Uint8Array> }
  | { kind: 'running', step: string }
  | { kind: 'done', result: ConvertResult, created: number, updated: number, unchanged: number, root: string | null }
  | { kind: 'error', message: string }

/**
 * Import a Notion "Export → HTML" zip under `parentId` (null: the workspace's top level). The zip is read and
 * converted here in the browser; the server only sees files and pages, through the same API as scripts/notion/upload.ts.
 */
export function NotionImportDialog({ open, onClose, parentId, parentTitle, workspaceId }: { open: boolean, onClose: () => void, parentId: string | null, parentTitle?: string, workspaceId?: string }) {
  const [stage, setStage] = useState<Stage>({ kind: 'pick' })
  const navigate = useNavigate()
  const running = stage.kind === 'running' || stage.kind === 'reading'
  const close = () => { if (running) return; setStage({ kind: 'pick' }); onClose() }
  const fail = (e: unknown) => setStage({ kind: 'error', message: e instanceof ApiError || e instanceof Error ? e.message : String(e) })

  const read = async (file: File) => {
    setStage({ kind: 'reading' })
    try {
      // Loaded on demand: the HTML parser is large and only this dialog needs it.
      const [{ readExportZip }, { convertNotionHtml }] = await Promise.all([import('@/shared/notion/zip'), import('@/shared/notion/html')])
      const files = readExportZip(new Uint8Array(await file.arrayBuffer()))
      setStage({ kind: 'ready', name: file.name, result: convertNotionHtml(files), files })
    } catch (e) { fail(e) }
  }

  const run = async (result: ConvertResult, files: Map<string, Uint8Array>) => {
    // The target page's own workspace, which need not be the one the sidebar shows.
    const ws = (path: string) => `/api/workspaces/${workspaceId ?? currentWorkspace()}${path}`
    const step = (s: string) => setStage({ kind: 'running', step: s })
    try {
      const ids = result.pages.map(p => p.id)
      step('检查已有页面…')
      const { collections } = await api<{ collections: Record<string, CollectionSchema> }>(ws('/import/check'), { body: { ids } })
      const { alignBundle } = await import('@/shared/notion/align')
      const pages = alignBundle(result.pages, collections)
      const fileIds: Record<string, string> = {}
      let next = 0, doneFiles = 0
      const uploader = async () => {
        while (next < result.files.length) {
          const f = result.files[next++]
          const form = new FormData()
          form.append('file', new File([files.get(f.path)! as BlobPart], f.name, { type: f.mime }))
          fileIds[f.key] = (await api<{ id: string }>(ws('/files'), { form })).id
          step(`上传文件 ${++doneFiles}/${result.files.length}`)
        }
      }
      await Promise.all([uploader(), uploader(), uploader(), uploader()])
      const counts = { created: 0, updated: 0, unchanged: 0 }
      for (let i = 0; i < pages.length; i += BATCH) {
        step(`写入页面 ${Math.min(i + BATCH, pages.length)}/${pages.length}`)
        const r = await api<typeof counts>(ws('/import'), { body: { parentId, pages: pages.slice(i, i + BATCH), fileIds } })
        counts.created += r.created; counts.updated += r.updated; counts.unchanged += r.unchanged
      }
      for (let i = 0; i < ids.length; i += BATCH) {
        step(`整理链接 ${Math.min(i + BATCH, ids.length)}/${ids.length}`)
        await api(ws('/import/finish'), { body: { ids: ids.slice(i, i + BATCH) } })
      }
      await refreshTree()
      setStage({ kind: 'done', result, ...counts, root: result.pages.find(p => p.parentId === null)?.id ?? null })
    } catch (e) { fail(e) }
  }

  return (
    <Modal open={open} onClose={close} title={`从 Notion 导入${parentTitle !== undefined ? `到「${parentTitle || '未命名'}」` : '到顶层'}`}>
      <div className="px-5 pb-5 text-sm text-ink-soft space-y-3">
        {stage.kind === 'pick' && <>
          <p>在 Notion 页面菜单里选「导出」，格式选 <b>HTML</b>，勾选包含子页面，把下载的 zip 选在这里。已经导入过的页面会更新为新版本，不会重复创建。</p>
          <label className="flex items-center justify-center gap-2 h-20 rounded-lg border border-dashed border-line-strong hover:bg-sunken cursor-pointer text-ink">
            <FileArchive size={16} /> 选择 zip 文件
            <input type="file" accept=".zip,application/zip" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void read(f) }} />
          </label>
        </>}
        {stage.kind === 'reading' && <p className="flex items-center gap-2"><Spinner /> 正在读取导出…</p>}
        {stage.kind === 'ready' && <>
          <p className="text-ink">{stage.name}</p>
          <Report result={stage.result} />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>重新选择</Button>
            <Button variant="solid" onClick={() => void run(stage.result, stage.files)}>导入</Button>
          </div>
        </>}
        {stage.kind === 'running' && <p className="flex items-center gap-2"><Spinner /> {stage.step}</p>}
        {stage.kind === 'done' && <>
          <p className="text-ink">导入完成：新建 {stage.created} 个页面，更新 {stage.updated} 个{stage.unchanged ? `，${stage.unchanged} 个没有变化` : ''}。</p>
          <Report result={stage.result} />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={close}>关闭</Button>
            {stage.root && <Button variant="solid" onClick={() => { const root = stage.root!; close(); navigate(`/p/${root}`) }}>打开</Button>}
          </div>
        </>}
        {stage.kind === 'error' && <>
          <p className="text-danger">{stage.message}</p>
          <div className="flex justify-end"><Button variant="outline" onClick={() => setStage({ kind: 'pick' })}>重新选择</Button></div>
        </>}
      </div>
    </Modal>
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
    <div className="rounded-lg bg-sunken px-3 py-2 space-y-1">
      <p>{report.pages} 个页面（其中 {report.collections} 个集合），{report.files} 个文件</p>
      {notes.map(n => <p key={n} className="text-muted text-xs leading-5">{n}</p>)}
    </div>
  )
}
