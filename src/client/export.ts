import { zip, type Zippable } from 'fflate'
import { COPY_BATCH, type CopyPlan, type GroupPage } from '@/shared/copy'
import { filePath, groupTexts, type GroupFile } from '@/shared/group-files'
import { SYS } from '@/shared/model'
import { fileIdsIn } from '@/shared/file-ref'
import { api } from './api'
import { readDraft } from './draft'
import { firstSlots, type NewPage } from './newPageRules'
import { readBody } from './room'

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
  const list = [...files.values()], out = texts(pages, list)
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
  return pack(out)
}

/** The same of pages only this browser has, parents first. `missing`: files that could not be had, most likely offline. */
export async function exportUnsent(records: NewPage[]): Promise<{ blob: Blob, missing: number }> {
  const pages = await Promise.all(records.map(async (r, i): Promise<GroupPage> => {
    const { props = {}, schema, views } = { ...firstSlots(r), ...(await readDraft(r.id))?.slots }
    return { id: r.id, parentId: i ? r.parentId : null, kind: r.kind, title: String(props[SYS.title] ?? ''), main: await readBody(r.userId, r.id), props, ...(r.kind === 'collection' ? { schema, views } : {}) }
  }))
  const files: GroupFile[] = [], bytes: Zippable = {}
  let missing = 0
  for (const id of fileIdsIn(JSON.stringify(pages))) {
    const res = await fetch(`/files/${id}`).catch(() => null)
    if (!res?.ok) { missing++; continue }
    const f = { id, name: id, mime: res.headers.get('content-type')?.split(';')[0] ?? '' }
    files.push(f)
    bytes[filePath(f)] = [new Uint8Array(await res.arrayBuffer()), { level: PACKED.test(f.mime) ? 0 : 6 }]
  }
  return { blob: await pack({ ...texts(pages, files), ...bytes }), missing }
}

function texts(pages: GroupPage[], files: GroupFile[]): Zippable {
  return Object.fromEntries([...groupTexts(pages, files)].map(([path, text]) => [path, new TextEncoder().encode(text)]))
}
function pack(out: Zippable): Promise<Blob> {
  // Marked as made on Unix: the `unzip` of macOS garbles names that are not ASCII otherwise.
  return new Promise((resolve, reject) => zip(out, { os: 3, attrs: 0o644 << 16 }, (e, data) => e ? reject(e) : resolve(new Blob([data as BlobPart], { type: 'application/zip' }))))
}
