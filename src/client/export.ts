import { zip, type Zippable } from 'fflate'
import { COPY_BATCH, type CopyPlan, type GroupPage } from '@/shared/copy'
import { filePath, groupTexts, type GroupFile } from '@/shared/group-files'
import { api } from './api'

const PACKED = /^(image\/(?!svg|bmp)|video\/|audio\/|font\/woff|application\/(zip|gzip|pdf))/

/** The zip of a page and everything below it, ready to be saved. */
export async function exportZip(plan: CopyPlan, progress: (what: 'pages' | 'files', done: number, of: number) => void): Promise<Blob> {
  const pages: GroupPage[] = [], files = new Map<string, GroupFile>()
  for (let at = 0; at < plan.pages.length; at += COPY_BATCH) {
    progress('pages', at, plan.pages.length)
    const r = await api<{ pages: GroupPage[], files: GroupFile[] }>(`/api/pages/${plan.root.id}/export`, { body: { pages: plan.pages.slice(at, at + COPY_BATCH) } })
    pages.push(...r.pages)
    for (const f of r.files) files.set(f.id, f)
  }
  const list = [...files.values()], out: Zippable = {}
  for (const [path, text] of groupTexts(pages, list)) out[path] = new TextEncoder().encode(text)
  let next = 0, done = 0
  const fetcher = async () => {
    while (next < list.length) {
      const f = list[next++], res = await fetch(`/files/${f.id}`)
      if (!res.ok) throw new Error(`文件「${f.name}」没能下载`)
      // Already compressed: packing it again costs time and saves nothing.
      out[filePath(f)] = [new Uint8Array(await res.arrayBuffer()), { level: PACKED.test(f.mime) ? 0 : 6 }]
      progress('files', ++done, list.length)
    }
  }
  await Promise.all([fetcher(), fetcher(), fetcher(), fetcher()])
  // Marked as made on Unix: the `unzip` of macOS garbles names that are not ASCII otherwise.
  return new Promise((resolve, reject) => zip(out, { os: 3, attrs: 0o644 << 16 }, (e, data) => e ? reject(e) : resolve(new Blob([data as BlobPart], { type: 'application/zip' }))))
}
