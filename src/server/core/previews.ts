import { THUMB_WIDTHS, posterSize, thumbShrinks } from '@/shared/model'
import { imageSize, type Size } from './imagesize'

// Thumbnails and video covers that browsers make and send along (spec: 2026-12-28-client-thumbs). What arrives is looked at
// before it is kept: it stands for the file wherever the file is shown.

// Change the prefix whenever thumbnails must be made again. It must not start with an earlier one (`thumbs/`), which
// is then deleted by prefix. The object's own type tells what is in it: a browser that writes no webp sends JPEG.
export const thumbKey = (id: string, w: number) => `thumbs-v2/${id}/${w}.webp`
export const posterKey = (id: string) => `posters/${id}`
/** Everything stored for a file besides itself. */
export const previewKeys = (id: string) => [...THUMB_WIDTHS.map(w => thumbKey(id, w)), posterKey(id)]

/** A video's cover, and the size the video is shown at. */
export interface Poster extends Size { data: Uint8Array }
export interface Previews { thumbs: { w: number, data: Uint8Array }[], poster: Poster | null }

const MAX_PREVIEW = 3 * 1024 * 1024

async function picture(form: FormData, name: string): Promise<Uint8Array | null> {
  const f = form.get(name)
  return f && typeof f !== 'string' && f.size <= MAX_PREVIEW ? new Uint8Array(await f.arrayBuffer()) : null
}

export async function readPoster(form: FormData): Promise<Poster | null> {
  const data = await picture(form, 'poster')
  return data && { data, width: Number(form.get('width')), height: Number(form.get('height')) }
}

export async function readPreviews(form: FormData): Promise<Previews> {
  const thumbs = await Promise.all(THUMB_WIDTHS.map(async w => ({ w, data: await picture(form, `thumb${w}`) })))
  return { thumbs: thumbs.flatMap(({ w, data }) => data ? [{ w, data }] : []), poster: await readPoster(form) }
}

/** The type and size of a webp or JPEG; null for anything else. */
function look(b: Uint8Array): Size & { mime: string } | null {
  const mime = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : String.fromCharCode(...b.subarray(8, 12)) === 'WEBP' ? 'image/webp' : null
  const size = mime && imageSize(b, mime)
  return size && { mime, ...size }
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1

/** The type of `data` if it is the thumbnail of `file` at width `w`. */
function thumbType(file: { mime: string } & Partial<Size>, w: number, data: Uint8Array): string | null {
  const p = look(data), { width, height } = file
  if (!p || p.width !== w || !width || !height || !thumbShrinks(file, w)) return null
  // The size on record ignores the EXIF orientation, which the thumbnail has applied.
  return near(p.height, w * height / width) || near(p.height, w * width / height) ? p.mime : null
}

/** Store the thumbnails that fit `file`; answers with their widths. What `fill` means, see redoThumbs in files.ts. */
export async function replaceThumbs(bucket: R2Bucket, file: { id: string, mime: string, width: number | null, height: number | null }, thumbs: Previews['thumbs'], fill: boolean): Promise<number[]> {
  const size = { mime: file.mime, width: file.width ?? undefined, height: file.height ?? undefined }
  const made = await Promise.all(THUMB_WIDTHS.filter(w => thumbShrinks(size, w)).map(async w => {
    const data = thumbs.find(x => x.w === w)?.data, contentType = data && thumbType(size, w, data)
    if (contentType) await bucket.put(thumbKey(file.id, w), data, { httpMetadata: { contentType }, ...(fill ? { onlyIf: { etagDoesNotMatch: '*' } } : {}) })
    else if (!fill) await bucket.delete(thumbKey(file.id, w))
    return contentType ? [w] : []
  }))
  return made.flat()
}

/** The type of a cover if it is one of a video that size. */
export function posterType({ data, width, height }: Poster): string | null {
  const p = look(data)
  if (!p || ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 16384)) return null
  const want = posterSize(width, height)
  return near(p.width, want.width) && near(p.height, want.height) ? p.mime : null
}

/** Keep what fits the new file and drop the rest; answers with the size of the video whose cover was kept. Never fails. */
export async function keepPreviews(bucket: R2Bucket, id: string, file: { mime: string } & Partial<Size>, { thumbs, poster }: Previews): Promise<Size | null> {
  const put = async (key: string, data: Uint8Array, contentType: string | null) => {
    if (!contentType) return false
    try { await bucket.put(key, data, { httpMetadata: { contentType } }); return true } catch (e) { console.warn('preview not kept', key, e); return false }
  }
  const [cover] = await Promise.all([
    poster && file.mime.startsWith('video/') ? put(posterKey(id), poster.data, posterType(poster)) : false,
    ...thumbs.map(({ w, data }) => put(thumbKey(id, w), data, thumbType(file, w, data))),
  ])
  return cover ? { width: poster!.width, height: poster!.height } : null
}
