// Removes what a camera wrote about a shot (place, time, device: EXIF, XMP, IPTC, content credentials) from JPEG,
// PNG, WebP, HEIC and AVIF files. Only the container is edited, never the coded pixels; ICC profiles and the
// orientation stay. No runtime APIs, so scripts can use it on files already stored. Spec: 2026-12-26-strip-exif.

/** A run of the input to keep, or new bytes. */
type Piece = [from: number, to: number] | Uint8Array

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))
const bytes = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/**
 * The file without capture info. Works inside `b` and returns a part of it, so `b` is spent afterwards; a Worker has
 * no room for another copy of a 50 MB upload. Other formats, and files too broken to be sure of finding everything,
 * come back untouched.
 */
export function stripExif(b: Uint8Array): Uint8Array {
  try {
    if (b[0] === 0xff && b[1] === 0xd8) return rebuild(b, jpeg(b))
    if (ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n') return rebuild(b, png(b))
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return rebuild(b, webp(b))
    if (ascii(b, 4, 4) === 'ftyp') return heif(b)
  } catch { /* a length or offset pointed outside the file; nothing has been written yet */ }
  return b
}

/** Moves the pieces together at the start of `b`. New bytes are never longer than what they replace, so nothing unread is overwritten. */
function rebuild(b: Uint8Array, pieces: Piece[] | null): Uint8Array {
  if (!pieces) return b
  let at = 0
  for (const p of pieces) {
    if (p instanceof Uint8Array) { b.set(p, at); at += p.length; continue }
    if (p[0] !== at) b.copyWithin(at, p[0], p[1])
    at += p[1] - p[0]
  }
  return at === b.length ? b : b.subarray(0, at)
}

function keep(pieces: Piece[], from: number, to: number) {
  const last = pieces[pieces.length - 1]
  if (last && !(last instanceof Uint8Array) && last[1] === from) last[1] = to
  else pieces.push([from, to])
}

// ---- orientation ----

/** The orientation (2–8) in a TIFF block, null when it is upright, absent or unreadable. */
function orientationOf(tiff: Uint8Array): number | null {
  const little = ascii(tiff, 0, 4) === 'II*\0'
  if (!little && ascii(tiff, 0, 4) !== 'MM\0*') return null
  const v = viewOf(tiff)
  if (tiff.length < 8) return null
  const ifd = v.getUint32(4, little)
  if (ifd < 8 || ifd + 2 > tiff.length) return null
  const n = v.getUint16(ifd, little)
  // A complete IFD is what makes this block at least as long as orientationTiff's.
  if (!n || ifd + 2 + n * 12 + 4 > tiff.length) return null
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    if (v.getUint16(e, little) !== 0x0112) continue
    const value = v.getUint16(e + 8, little)
    return value >= 2 && value <= 8 ? value : null
  }
  return null
}

/** A TIFF block saying only the orientation; without one, an empty but valid block. */
const orientationTiff = (o: number | null) => o
  ? Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0)
  : Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0)

const EXIF_HEAD = 'Exif\0\0'

// ---- JPEG ----

const isRestart = (m: number) => m >= 0xd0 && m <= 0xd7
/** Markers that end the coded data of a scan. Reserved codes only occur in damaged data, which decoders read past. */
const endsScan = (m: number) => m >= 0xc0 && m !== 0xff && !isRestart(m)

function jpeg(b: Uint8Array): Piece[] | null {
  const v = viewOf(b), out: Piece[] = [[0, 2]]
  let o = 2, scanned = false, exif = false
  for (;;) {
    // Between segments decoders skip anything up to the next marker, and any number of fill bytes before it.
    while (o < b.length && b[o] !== 0xff) o++
    while (b[o + 1] === 0xff) o++
    const m = b[o + 1]
    if (m === undefined || m === 0xd8) return scanned ? out : null
    // Whatever follows the end of the picture (gain map, motion photo video) is left behind.
    if (m === 0xd9) { if (!scanned) return null; keep(out, o, o + 2); return out }
    if (m < 0xc0 || isRestart(m)) { o += 2; continue }
    if (o + 4 > b.length) return scanned ? out : null
    const end = o + 2 + v.getUint16(o + 2)
    if (end < o + 4 || end > b.length) return scanned ? out : null
    if (m === 0xda) {
      let e = end
      for (;;) {
        e = b.indexOf(0xff, e)
        if (e < 0 || e + 1 >= b.length) { e = b.length; break }
        if (endsScan(b[e + 1])) break
        e++
      }
      keep(out, o, e)
      o = e; scanned = true
      continue
    }
    if (m === 0xe1 && !exif && ascii(b, o + 4, 6) === EXIF_HEAD) {
      exif = true
      const turned = orientationOf(b.subarray(o + 10, end))
      if (turned) {
        const tiff = orientationTiff(turned)
        out.push(concat(Uint8Array.of(0xff, 0xe1, 0, 8 + tiff.length), bytes(EXIF_HEAD), tiff))
      }
    } else if (m < 0xe0 || m > 0xef || m === 0xe0 || m === 0xee || (m === 0xe2 && ascii(b, o + 4, 12) === 'ICC_PROFILE\0')) {
      keep(out, o, end)
    }
    o = end
  }
}

// ---- PNG ----

const crc32 = (b: Uint8Array) => {
  let c = ~0
  for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0) }
  return ~c >>> 0
}

/** Text chunks converters copy EXIF, XMP and IPTC to; ImageMagick writes the coordinates once more as plain `exif:GPSLatitude`. */
const COPIED_TEXT = /^(XML:com\.adobe\.xmp$|(Make|Model|Creation Time)$|(exif|tiff|xmp|iptc|photoshop):|Raw profile type (?!icc$|icm$))/i

function png(b: Uint8Array): Piece[] | null {
  const v = viewOf(b), out: Piece[] = [[0, 8]]
  let o = 8, pixels = false, exif = false
  while (o + 8 <= b.length) {
    const type = ascii(b, o + 4, 4), end = o + 12 + v.getUint32(o)
    const data = type === 'IDAT' || type === 'fdAT'
    if (end > b.length) {
      if (data) keep(out, o, b.length)
      else if (!pixels) return null
      return out
    }
    pixels ||= data
    if (type === 'eXIf') {
      const turned = exif ? null : orientationOf(b.subarray(o + 8, end - 4))
      exif = true
      if (turned) {
        const body = concat(bytes('eXIf'), orientationTiff(turned)), chunk = new Uint8Array(body.length + 8)
        chunk.set(body, 4)
        viewOf(chunk).setUint32(0, body.length - 4)
        viewOf(chunk).setUint32(body.length + 4, crc32(body))
        out.push(chunk)
      }
    } else if (type !== 'caBX' && !(/^(tEXt|zTXt|iTXt)$/.test(type) && COPIED_TEXT.test(ascii(b, o + 8, Math.min(80, end - o - 12)).split('\0')[0]))) {
      keep(out, o, end)
    }
    o = end
    if (type === 'IEND') return out
  }
  return pixels ? out : null
}

// ---- WebP ----

const VP8X_XMP = 0x04, VP8X_EXIF = 0x08

function webp(b: Uint8Array): Piece[] | null {
  const v = viewOf(b), riff = b.slice(0, 12), out: Piece[] = [riff]
  const stop = Math.min(8 + v.getUint32(4, true), b.length)
  let o = 12, header: Uint8Array | null = null, pixels = false, exif = false
  while (o + 8 <= stop) {
    const type = ascii(b, o, 4), size = v.getUint32(o + 4, true), end = o + 8 + size
    // Cut off after the picture: browsers still show it.
    if (end > stop) break
    pixels ||= type === 'VP8 ' || type === 'VP8L' || type === 'ANMF'
    const next = Math.min(end + (size & 1), stop)
    if (type === 'VP8X') {
      header = b.slice(o, next)
      header[8] &= ~(VP8X_XMP | VP8X_EXIF)
      out.push(header)
    } else if (type === 'EXIF') {
      const head = ascii(b, o + 8, 6) === EXIF_HEAD ? 6 : 0
      const turned = exif ? null : orientationOf(b.subarray(o + 8 + head, end))
      exif = true
      // Safari turns the picture by it, Chromium does not. Without a VP8X header nobody may read it.
      if (turned && header) {
        const tiff = orientationTiff(turned)
        header[8] |= VP8X_EXIF
        out.push(concat(bytes('EXIF'), Uint8Array.of(tiff.length, 0, 0, 0), tiff))
      }
    } else if (type !== 'XMP ' && type !== 'C2PA') {
      keep(out, o, next)
    }
    o = next
  }
  if (!pixels) return null
  const length = out.reduce((n, p) => n + (p instanceof Uint8Array ? p.length : p[1] - p[0]), 0)
  viewOf(riff).setUint32(4, length - 8, true)
  return out
}

// ---- HEIC, AVIF ----

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'mif2', 'msf1', 'miaf', 'avif', 'avis'])

interface Box { type: string, start: number, body: number, end: number }

/** The box at `o`, null when there is no complete one before `stop`. */
function boxAt(b: Uint8Array, o: number, stop: number): Box | null {
  if (o + 8 > stop) return null
  const v = viewOf(b)
  let size = v.getUint32(o), head = 8
  if (size === 1) { size = Number(v.getBigUint64(o + 8)); head = 16 } else if (size === 0) size = stop - o
  return size < head || o + size > stop ? null : { type: ascii(b, o + 4, 4), start: o, body: o + head, end: o + size }
}

function boxesIn(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = []
  for (let o = from; o < to;) {
    const box = boxAt(b, o, to)
    if (!box) throw new RangeError('broken box')
    out.push(box)
    o = box.end
  }
  return out
}

/**
 * Image data is found by absolute offsets, so nothing before it may move: items are overwritten in place, and boxes
 * that are not part of the picture become empty `free` boxes, or are cut off at the end of the file.
 */
function heif(b: Uint8Array): Uint8Array {
  const ftyp = boxAt(b, 0, b.length)
  if (!ftyp) return b
  const brands = [ftyp.body, ...Array.from({ length: Math.max(0, (ftyp.end - ftyp.body - 8) >> 2) }, (_, i) => ftyp.body + 8 + i * 4)]
  if (!brands.some(o => HEIF_BRANDS.has(ascii(b, o, 4)))) return b

  const top: Box[] = []
  for (let o = 0; o < b.length;) {
    const box = boxAt(b, o, b.length)
    // Loose bytes after the picture are cut off with the rest; before it, something is missing.
    if (!box) { if (top.some(x => x.type === 'mdat')) break; return b }
    top.push(box)
    o = box.end
  }
  const last = top.findLast(x => PICTURE.has(x.type))!
  const blank = top.filter(x => !PICTURE.has(x.type) && x.start < last.start)
  const within = (parent: Box) => {
    for (const x of boxesIn(b, parent.body, parent.end)) {
      if (x.type === 'udta' || x.type === 'meta' || x.type === 'uuid') blank.push(x)
      else if (x.type === 'trak') within(x)
    }
  }
  for (const x of top) if (x.type === 'moov') within(x)

  const meta = top.find(x => x.type === 'meta')
  const writes = meta ? itemWrites(b, meta) : []
  if (!writes) return b
  for (const [at, data] of writes) b.set(data, at)
  for (const x of blank) { b.set(bytes('free'), x.start + 4); b.fill(0, x.body, x.end) }
  return last.end === b.length ? b : b.subarray(0, last.end)
}
const PICTURE = new Set(['ftyp', 'meta', 'mdat', 'moov'])

/** What to write over the EXIF and XMP items; null when one of them cannot be located. */
function itemWrites(b: Uint8Array, meta: Box): [at: number, data: Uint8Array][] | null {
  const v = viewOf(b), boxes = boxesIn(b, meta.body + 4, meta.end)
  const iinf = boxes.find(x => x.type === 'iinf'), iloc = boxes.find(x => x.type === 'iloc'), idat = boxes.find(x => x.type === 'idat')
  if (!iinf) return []
  const items = new Map<number, 'exif' | 'xmp'>()
  for (const x of boxesIn(b, iinf.body + (b[iinf.body] ? 8 : 6), iinf.end)) {
    const version = b[x.body]
    if (x.type !== 'infe' || version < 2) return null
    const id = version === 2 ? v.getUint16(x.body + 4) : v.getUint32(x.body + 4), at = x.body + (version === 2 ? 8 : 10)
    const type = ascii(b, at, 4)
    if (type === 'Exif') items.set(id, 'exif')
    // After the type come the item's name and content type, each ending in NUL.
    else if (type === 'mime' && ascii(b, at + 4, Math.min(1024, x.end - at - 4)).split('\0')[1] === 'application/rdf+xml') items.set(id, 'xmp')
  }
  if (!items.size) return []
  if (!iloc) return null

  const version = b[iloc.body], sizes = v.getUint16(iloc.body + 4)
  const offsetSize = sizes >> 12, lengthSize = (sizes >> 8) & 15, baseSize = (sizes >> 4) & 15, indexSize = version ? sizes & 15 : 0
  if (version > 2 || !lengthSize) return null
  let o = iloc.body + 6
  const read = (size: number) => {
    const n = size === 0 ? 0 : size === 2 ? v.getUint16(o) : size === 4 ? v.getUint32(o) : size === 8 ? Number(v.getBigUint64(o)) : NaN
    o += size
    return n
  }
  const writes: [number, Uint8Array][] = []
  let total = 0
  for (let left = read(version < 2 ? 2 : 4); left > 0; left--) {
    const id = read(version < 2 ? 2 : 4), method = version ? read(2) & 15 : 0, source = read(2), base = read(baseSize)
    const extents = Array.from({ length: read(2) }, () => { read(indexSize); return { at: base + read(offsetSize), size: read(lengthSize) } })
    if (o > iloc.end) return null
    const kind = items.get(id)
    if (!kind) continue
    items.delete(id)
    if (source || method > 1 || (method === 1 && !idat)) return null
    const [from, stop] = method ? [idat!.body, idat!.end] : [0, b.length]
    let size = 0
    for (const e of extents) {
      e.at += from
      // A length of 0 means "all of the source", which is never just this item.
      if (!(e.size > 0 && e.at >= from && e.at + e.size <= stop)) return null
      size += e.size
    }
    // Extents may overlap in a hostile file; the copies must stay bounded.
    if ((total += size) > b.length) return null
    const data = new Uint8Array(size)
    if (kind === 'xmp') data.fill(0x20)
    else {
      const old = concat(...extents.map(e => b.subarray(e.at, e.at + e.size)))
      const tiff = size > 4 ? orientationTiff(orientationOf(old.subarray(4 + viewOf(old).getUint32(0)))) : null
      // The leading 4 bytes, the offset of the TIFF block, stay 0.
      if (tiff && 4 + tiff.length <= size) data.set(tiff, 4)
    }
    let done = 0
    for (const e of extents) { writes.push([e.at, data.subarray(done, done + e.size)]); done += e.size }
  }
  return items.size ? null : writes
}
