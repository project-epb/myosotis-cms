import { GONE, ascii, bytes, concat, movedBy, u16, utf8, viewOf, type Edit, type Moved } from './bytes'
import { attachmentEdits } from './attached'
import { tells } from './evidence'
import { readExif, writeExif, type Exif } from './tiff'
import { moveAttachments, readXmp, writeXmp } from './xmp'

interface Segment { marker: number, from: number, body: number, to: number }
/** `end`: behind the end marker, or where a picture that breaks off (`whole` false) stops making sense. */
interface Scan { segments: Segment[], end: number, whole: boolean }

const EXIF = 'Exif\0\0', XMP = 'http://ns.adobe.com/xap/1.0/\0', MPF = 'MPF\0', ICC = 'ICC_PROFILE\0', ISO_GAIN_MAP = 'urn:iso:std:iso:ts:21496:-1\0'

export const isJpeg = (b: Uint8Array, o: number) => b[o] === 0xff && b[o + 1] === 0xd8 && b[o + 2] === 0xff
/** For looking through data: those three bytes turn up by chance every 16 MB, so another segment must follow the first. */
export const isAttachedJpeg = (b: Uint8Array, o: number) => isJpeg(b, o) && b[o + 3] >= 0xc0 && b[o + 4 + (b[o + 4] << 8 | b[o + 5])] === 0xff

// ---- segments ----

const isRestart = (m: number) => m >= 0xd0 && m <= 0xd7
/** Markers that end the coded data of a scan. Reserved codes only occur in damaged data, which decoders read past. */
const endsScan = (m: number) => m >= 0xc0 && m !== 0xff && !isRestart(m)

/** The segments of the picture at `from`; null when it breaks off before any image data. */
function scan(b: Uint8Array, from: number, stop: number): Scan | null {
  const v = viewOf(b), segments: Segment[] = []
  let o = from + 2, scanned = false
  for (;;) {
    // Between segments decoders skip anything up to the next marker, and any number of fill bytes before it.
    while (o < stop && b[o] !== 0xff) o++
    while (o + 1 < stop && b[o + 1] === 0xff) o++
    const m = o + 1 < stop ? b[o + 1] : undefined
    const until = (end: number, whole = false) => scanned ? { segments, end, whole } : null
    if (m === undefined) return until(stop)
    if (m === 0xd8) return until(o)
    if (m === 0xd9) return until(o + 2, true)
    if (m < 0xc0 || isRestart(m)) { o += 2; continue }
    const end = o + 4 > stop ? Infinity : o + 2 + v.getUint16(o + 2)
    if (end < o + 4 || end > stop) return until(o)
    segments.push({ marker: m, from: o, body: o + 4, to: end })
    o = end
    if (m !== 0xda) continue
    scanned = true
    for (;;) {
      o = b.indexOf(0xff, o)
      if (o < 0 || o + 1 >= stop) { o = stop; break }
      if (endsScan(b[o + 1])) break
      o++
    }
  }
}

// ---- a picture and what is attached to it ----

/** The edits for a whole file; null when it is too broken to be sure of finding everything. */
export function jpegEdits(b: Uint8Array): Edit[] | null {
  const picture = scan(b, 0, b.length)
  if (!picture) return null
  const { segments, end } = picture, exif = exifOf(b, segments)
  const attached = attachmentEdits(b, end, b.length, exif.known, false)
  // Apple's older gain maps say here what they are, and need the headroom from the picture's maker note.
  const withHeadroom = end < b.length && includes(b, end, b.length, 'aux:hdrgainmap')
  return [...pictureEdits(b, 0, picture, exif, withHeadroom, { stop: b.length, moved: movedBy(attached) }), ...attached]
}

/** A JPEG attached to another picture, null when it is broken: what follows it could not be told from its image data. */
export function attachedJpeg(b: Uint8Array, from: number, stop: number): { end: number, edits: Edit[] } | null {
  const picture = scan(b, from, stop)
  return picture?.whole ? { end: picture.end, edits: pictureEdits(b, from, picture, exifOf(b, picture.segments), false, null) } : null
}

const includes = (b: Uint8Array, from: number, to: number, text: string) => {
  const needle = bytes(text)
  for (let o = b.indexOf(needle[0], from); o >= 0 && o + needle.length <= to; o = b.indexOf(needle[0], o + 1)) if (needle.every((c, i) => b[o + i] === c)) return true
  return false
}

const isExif = (b: Uint8Array, s: Segment) => s.marker === 0xe1 && ascii(b, s.body, 6) === EXIF
/** Of several EXIF segments readers take the first. */
function exifOf(b: Uint8Array, segments: Segment[]): Exif {
  const s = segments.find(s => isExif(b, s))
  return readExif(s ? b.subarray(s.body + 6, s.to) : GONE)
}

/** `attached`: where the file ends and how what follows the picture moves; null for a picture that is itself attached. */
function pictureEdits(b: Uint8Array, from: number, { segments, end }: Scan, exif: Exif, withHeadroom: boolean, attached: { stop: number, moved: Moved } | null): Edit[] {
  const edits: Edit[] = [], first = segments.find(s => isExif(b, s))
  const replace = (s: Segment, content: Uint8Array | null) => {
    // A segment holds 64 KB; what does not fit is not worth a second one.
    const data = content && content.length + 2 < 65536 ? concat(Uint8Array.of(0xff, s.marker), u16(content.length + 2), content) : GONE
    if (data.length !== s.to - s.from || data.some((x, i) => b[s.from + i] !== x)) edits.push({ from: s.from, to: s.to, data })
  }
  for (const s of segments) {
    const is = (id: string) => ascii(b, s.body, Math.min(id.length, s.to - s.body)) === id
    if (s.marker === 0xfe) { if (tells(b, s.body, s.to, exif.known)) replace(s, null) }
    else if (s.marker < 0xe0 || s.marker > 0xef || s.marker === 0xe0 || s.marker === 0xee) continue
    else if (s === first) {
      const tiff = writeExif(exif, withHeadroom)
      replace(s, tiff && concat(bytes(EXIF), tiff))
    } else if (s.marker === 0xe1 && is(XMP)) {
      const xmp = readXmp(utf8.read(b.subarray(s.body + XMP.length, s.to)))
      if (xmp && attached) moveAttachments(xmp, end, attached.stop, attached.moved)
      replace(s, xmp && concat(bytes(XMP), utf8.write(writeXmp(xmp))))
    } else if (s.marker === 0xe2 && is(MPF)) {
      const list = pictureList(b, s.body + MPF.length, s.to)
      if (!list) replace(s, null)
      else if (attached && list.entries) edits.push({ from: list.entries.from, to: list.entries.to, data: moved => movePictures(b, list, moved, from, end) })
    } else if (!(s.marker === 0xe2 && (is(ICC) || is(ISO_GAIN_MAP)))) replace(s, null)
  }
  return edits
}

// ---- MPF: the list of pictures in the file ----

interface PictureList { base: number, little: boolean, entries: { from: number, to: number } | null }

/** Null when it has fields that are not part of the format. */
function pictureList(b: Uint8Array, base: number, to: number): PictureList | null {
  const v = viewOf(b), little = ascii(b, base, 4) === 'II*\0'
  if (!little && ascii(b, base, 4) !== 'MM\0*') return null
  const ifd = base + v.getUint32(base + 4, little), n = v.getUint16(ifd, little)
  let entries: PictureList['entries'] = null
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12, tag = v.getUint16(e, little)
    if (e + 12 > to || tag < 0xb000 || tag > 0xb2ff) return null
    if (tag !== 0xb002) continue
    const size = v.getUint32(e + 4, little), at = base + v.getUint32(e + 8, little)
    if (at + size > to) return null
    entries = { from: at, to: at + size }
  }
  return { base, little, entries }
}

/** Sixteen bytes a picture: attributes, size, offset from the start of the list (0 for the first), dependencies. */
function movePictures(b: Uint8Array, { base, little, entries }: PictureList, moved: Moved, from: number, end: number): Uint8Array {
  const data = b.slice(entries!.from, entries!.to), v = viewOf(data)
  for (let o = 0; o + 16 <= data.length; o += 16) {
    const size = v.getUint32(o + 4, little), offset = v.getUint32(o + 8, little), start = offset ? base + offset : from, stop = offset ? start + size : end
    if (stop > b.length) continue
    v.setUint32(o + 4, moved(stop) - moved(start), little)
    if (offset) v.setUint32(o + 8, moved(start) - moved(base), little)
  }
  return data
}
