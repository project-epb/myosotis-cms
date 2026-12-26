import { GONE, apply, ascii, bytes, concat, u32, viewOf, type Edit } from './bytes'
import { tells } from './evidence'
import { attachedJpeg, isAttachedJpeg } from './jpeg'
import { isVideo, videoEdits } from './video'

// What phones append to a picture: gain maps, previews and other views as JPEG, the video of a motion photo, Samsung's list
// of blocks, and data only the maker's own gallery understands.

/** `fixed`: the container finds things by absolute offsets, so removed data is cleared instead and nothing gets shorter. */
export function attachmentEdits(b: Uint8Array, from: number, stop: number, known: string[], fixed: boolean): Edit[] {
  const drop = (from: number, to: number): Edit => ({ from, to, data: fixed ? 0 : GONE })
  const samsung = samsungEdits(b, from, stop, known), edits = samsung?.edits ?? [], end = samsung?.from ?? stop
  for (let o = from; o < end;) {
    let next: number
    if (isAttachedJpeg(b, o)) {
      const jpeg = attachedJpeg(b, o, end)
      next = jpeg?.end ?? nextFile(b, o + 3, end)
      edits.push(...!jpeg ? [drop(o, next)] : fixed ? cleaned(b, o, next, jpeg.edits) : jpeg.edits)
    } else if (isVideo(b, o)) {
      const video = videoEdits(b, o, end, known)
      next = video?.end ?? nextFile(b, o + 8, end)
      edits.push(...video?.edits ?? [drop(o, next)])
    } else {
      next = nextFile(b, o + 1, end)
      if (tells(b, o, next, known)) edits.push(drop(o, next))
    }
    o = next
  }
  return edits
}

/** Where the next JPEG or video starts. */
function nextFile(b: Uint8Array, from: number, stop: number): number {
  for (let o = from; o < stop; o++) {
    if (b[o] === 0xff ? isAttachedJpeg(b, o) : b[o] === 0x66 && o - 4 >= from && isVideo(b, o - 4)) return b[o] === 0xff ? o : o - 4
  }
  return stop
}

/** A JPEG whose place must not change size: the cleaned one, followed by zeros. */
function cleaned(b: Uint8Array, from: number, to: number, edits: Edit[]): Edit[] {
  if (!edits.length) return []
  const left = apply(b.slice(from, to), edits.map(e => ({ ...e, from: e.from - from, to: e.to - from })))
  const data = new Uint8Array(to - from)
  if (left.length <= data.length) data.set(left)
  return [{ from, to, data }]
}

// ---- Samsung ----

/** The country the phone was in, and the time. */
const TELLING = /^(MCC_Data|Image_UTC_Data)$/

/**
 * Samsung's trailer: blocks (two zero bytes, type, name length, name, data), then a directory `SEFH` counting back to them
 * and `SEFT`. All of it keeps its size, so the video in it stays where the XMP says; removed blocks are cleared and unlisted.
 */
function samsungEdits(b: Uint8Array, from: number, stop: number, known: string[]): { from: number, edits: Edit[] } | null {
  if (stop - from < 20 || ascii(b, stop - 4, 4) !== 'SEFT') return null
  const v = viewOf(b), size = v.getUint32(stop - 8, true), dir = stop - 8 - size
  if (dir < from || ascii(b, dir, 4) !== 'SEFH') return null
  const count = v.getUint32(dir + 8, true)
  if (12 + count * 12 > size) return null
  const edits: Edit[] = [], left: Uint8Array[] = []
  let first = dir
  for (let i = 0; i < count; i++) {
    const entry = b.slice(dir + 12 + i * 12, dir + 24 + i * 12), start = dir - viewOf(entry).getUint32(4, true), end = start + viewOf(entry).getUint32(8, true)
    const data = start + 8 + (start >= from && start + 8 <= dir ? v.getUint32(start + 4, true) : Infinity)
    if (data > end || end > dir) return null
    first = Math.min(first, start)
    const inner = blockEdits(b, start, data, end, known)
    if (inner) { left.push(entry); edits.push(...inner) } else edits.push({ from: start, to: end, data: 0 })
  }
  const removed = (count - left.length) * 12
  if (removed) {
    // The directory ends where it did, so it starts later and its blocks are further back.
    for (const e of left) viewOf(e).setUint32(4, viewOf(e).getUint32(4, true) + removed, true)
    const length = u32(size - removed).reverse(), n = u32(left.length).reverse()
    edits.push({ from: dir, to: stop, data: concat(new Uint8Array(removed), b.slice(dir, dir + 8), n, ...left, b.slice(dir + 12 + count * 12, dir + size), length, bytes('SEFT')) })
  }
  return { from: first, edits }
}

/** The edits inside one block, null to remove it. */
function blockEdits(b: Uint8Array, start: number, data: number, end: number, known: string[]): Edit[] | null {
  if (TELLING.test(ascii(b, start + 8, Math.min(data - start - 8, 64)))) return null
  if (data === end) return []
  if (isAttachedJpeg(b, data)) { const jpeg = attachedJpeg(b, data, end); return jpeg && cleaned(b, data, end, jpeg.edits) }
  if (isVideo(b, data)) return videoEdits(b, data, end, known)?.edits ?? null
  return tells(b, start + 8, end, known) ? null : []
}
