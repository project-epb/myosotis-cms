import { LARGE_PICTURE, THUMB_WIDTHS, fileUrl, thumbShrinks, type ThumbWidth } from '@/shared/model'
import { api, type FileRow } from './api'
import { thumbsOf } from './previews'

// Thumbnails of pictures already stored, made again or for the first time (spec: 2026-12-28-client-thumbs).

/** In the background or with a person watching the progress, not between them and their upload. */
const PATIENCE_MS = 60_000

/** Sends the thumbnails this browser can make of a stored picture; null when it can make none. */
async function make(id: string) {
  const res = await fetch(fileUrl(id))
  if (!res.ok) throw new Error('原图读取失败')
  const thumbs = await thumbsOf(await res.blob(), PATIENCE_MS)
  if (!thumbs.length) return null
  const form = new FormData()
  for (const { w, blob } of thumbs) form.append(`thumb${w}`, blob)
  return form
}
const send = (workspace: string, id: string, form: FormData) => api<{ made: ThumbWidth[] }>(`${workspace}/files/${id}/thumbs`, { method: 'PUT', form })

/** Show the new thumbnails here: their addresses are the old ones, which the browser would keep for a day. */
async function refresh(id: string, widths: ThumbWidth[]) {
  await Promise.all(widths.map(w => fetch(fileUrl(id, w), { cache: 'reload' }).then(r => r.blob())))
  const at = `${fileUrl(id)}?w=`
  for (const img of document.images) {
    // Set to what they are, both are read again.
    if (img.srcset.includes(at)) img.srcset = img.srcset
    if (img.src.includes(at)) img.src = img.src
  }
}

/** Make all thumbnails again, by hand. False when this browser could not and left them to the server. */
export async function redoThumbs(workspace: string, file: FileRow): Promise<boolean> {
  const form = await make(file.id)
  if (!form && file.size > LARGE_PICTURE) throw new Error('这个浏览器打不开这张图；它超过 20 MB，服务器也处理不了')
  const { made } = await send(workspace, file.id, form ?? new FormData())
  await refresh(file.id, THUMB_WIDTHS.filter(w => thumbShrinks(file, w)))
  return made.length > 0
}

/** Make those a large picture lacks. One this browser cannot read stays as it is. */
export async function fillThumbs(workspace: string, id: string) {
  const form = await make(id)
  if (!form) return
  form.append('fill', '1')
  await refresh(id, (await send(workspace, id, form)).made)
}
