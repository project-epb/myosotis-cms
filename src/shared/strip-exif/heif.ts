import { GONE, ascii, boxAt, boxesIn, concat, freed, utf8, viewOf, type Box, type Edit } from './bytes'
import { attachmentEdits } from './attached'
import { tells } from './evidence'
import { readExif, writeExif } from './tiff'
import { movieEdits, videoEdits } from './video'
import { readXmp, writeXmp } from './xmp'

// HEIC and AVIF. Items are found by absolute offsets, so nothing may move: metadata is overwritten where it is. Gain maps,
// tone maps and depth are items like the picture and are not touched.

const BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'mif2', 'msf1', 'miaf', 'avif', 'avis'])

/** By the major brand or any compatible one. */
export function isHeif(b: Uint8Array): boolean {
  const ftyp = ascii(b, 4, 4) === 'ftyp' ? boxAt(b, 0, b.length) : null
  if (!ftyp) return false
  for (let o = ftyp.body; o < ftyp.end; o += o === ftyp.body ? 8 : 4) if (BRANDS.has(ascii(b, o, 4))) return true
  return false
}

export function heifEdits(b: Uint8Array): Edit[] | null {
  const top: Box[] = []
  let end = 0
  for (let x = boxAt(b, 0, b.length); x; x = boxAt(b, end, b.length)) { top.push(x); end = x.end }
  // Loose bytes may follow the picture; before it, something is missing.
  if (end < b.length && !top.some(x => x.type === 'mdat')) return null
  const meta = top.find(x => x.type === 'meta'), items = meta ? itemEdits(b, meta) : { edits: [], known: [] }
  if (!items) return null
  const { edits, known } = items
  for (const x of top) {
    if (x.type === 'ftyp' || x.type === 'meta' || x.type === 'mdat') continue
    // Motion photos: Google's box holds the video, Samsung's the same list of blocks as in its JPEGs.
    if (x.type === 'mpvd') edits.push(...videoEdits(b, x.body, x.end, known)?.edits ?? freed(x))
    else if (x.type === 'sefd') edits.push(...attachmentEdits(b, x.body, x.end, known, true))
    else if (x.type === 'moov') edits.push(...movieEdits(b, x, 0, false, known))
    else if (tells(b, x.body, x.end, known)) edits.push(...freed(x))
  }
  return [...edits, ...attachmentEdits(b, end, b.length, known, true)]
}

// ---- items ----

interface Extent { from: number, to: number }
type Kind = 'exif' | 'xmp' | 'other'

/** The edits for the metadata items, and what the EXIF says about camera and people; null when an item cannot be located. */
function itemEdits(b: Uint8Array, meta: Box): { edits: Edit[], known: string[] } | null {
  const boxes = boxesIn(b, meta.body + 4, meta.end), box = (type: string) => boxes.find(x => x.type === type)
  const kinds = itemKinds(b, box('iinf')), edits: Edit[] = [], known: string[] = []
  if (!kinds) return null
  if (!kinds.size) return { edits, known }
  const extents = itemExtents(b, box('iloc'), box('idat'), kinds)
  if (!extents) return null
  const read = (list: Extent[]) => concat(...list.map(e => b.subarray(e.from, e.to)))
  const write = (list: Extent[], data: Uint8Array) => { let at = 0; for (const e of list) { edits.push({ ...e, data: data.slice(at, at + e.to - e.from) }); at += e.to - e.from } }
  const withHeadroom = ascii(b, meta.body, Math.min(meta.end - meta.body, 1 << 16)).includes('aux:hdrgainmap')
  const of = (kind: Kind) => [...kinds].filter(([, k]) => k === kind).map(([id]) => extents.get(id)!)
  for (const list of of('exif')) {
    // The TIFF block comes after its offset, counted from behind these four bytes; the new one follows at once.
    const old = read(list), exif = readExif(old.length > 4 ? old.subarray(4 + viewOf(old).getUint32(0)) : GONE), next = new Uint8Array(old.length)
    const tiff = writeExif(exif, withHeadroom) ?? EMPTY
    if (4 + tiff.length <= next.length) next.set(tiff, 4)
    known.push(...exif.known)
    write(list, next)
  }
  for (const list of of('xmp')) {
    const old = read(list), xmp = readXmp(utf8.read(old)), text = xmp ? utf8.write(writeXmp(xmp)) : GONE, next = new Uint8Array(old.length).fill(0x20)
    if (text.length <= next.length) next.set(text)
    write(list, next)
  }
  for (const list of of('other')) if (list.some(e => tells(b, e.from, e.to, known))) write(list, new Uint8Array(list.reduce((n, e) => n + e.to - e.from, 0)))
  return { edits, known }
}
/** A valid TIFF block that says nothing. */
const EMPTY = Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0)

/** The items that are not pictures. */
function itemKinds(b: Uint8Array, iinf: Box | undefined): Map<number, Kind> | null {
  const kinds = new Map<number, Kind>(), v = viewOf(b)
  if (!iinf) return kinds
  for (const x of boxesIn(b, iinf.body + (b[iinf.body] ? 8 : 6), iinf.end)) {
    const version = b[x.body]
    if (x.type !== 'infe' || version < 2) return null
    const id = version === 2 ? v.getUint16(x.body + 4) : v.getUint32(x.body + 4), at = x.body + (version === 2 ? 8 : 10), type = ascii(b, at, 4)
    if (type === 'Exif') kinds.set(id, 'exif')
    // After the type come the item's name and content type, each ending in NUL.
    else if (type === 'mime') kinds.set(id, ascii(b, at + 4, Math.min(1024, x.end - at - 4)).split('\0')[1] === 'application/rdf+xml' ? 'xmp' : 'other')
    else if (type === 'uri ') kinds.set(id, 'other')
  }
  return kinds
}

function itemExtents(b: Uint8Array, iloc: Box | undefined, idat: Box | undefined, wanted: Map<number, Kind>): Map<number, Extent[]> | null {
  if (!iloc) return null
  const v = viewOf(b), version = b[iloc.body], sizes = v.getUint16(iloc.body + 4), found = new Map<number, Extent[]>()
  const offsetSize = sizes >> 12, lengthSize = (sizes >> 8) & 15, baseSize = (sizes >> 4) & 15, indexSize = version ? sizes & 15 : 0
  if (version > 2 || !lengthSize) return null
  let o = iloc.body + 6, total = 0
  const read = (size: number) => {
    const n = size === 0 ? 0 : size === 2 ? v.getUint16(o) : size === 4 ? v.getUint32(o) : size === 8 ? Number(v.getBigUint64(o)) : NaN
    o += size
    return n
  }
  for (let left = read(version < 2 ? 2 : 4); left > 0; left--) {
    const id = read(version < 2 ? 2 : 4), method = version ? read(2) & 15 : 0, source = read(2), base = read(baseSize)
    const extents = Array.from({ length: read(2) }, () => { read(indexSize); return { at: base + read(offsetSize), size: read(lengthSize) } })
    if (o > iloc.end) return null
    if (!wanted.has(id)) continue
    if (source || method > 1 || (method === 1 && !idat)) return null
    const [from, stop] = method ? [idat!.body, idat!.end] : [0, b.length]
    // A length of 0 means "all of the source", which is never just this item.
    if (extents.some(e => !(e.size > 0 && from + e.at + e.size <= stop))) return null
    // Extents may overlap in a hostile file; the copies must stay bounded.
    if ((total += extents.reduce((n, e) => n + e.size, 0)) > b.length) return null
    found.set(id, extents.map(e => ({ from: from + e.at, to: from + e.at + e.size })))
  }
  return [...wanted.keys()].every(id => found.has(id)) ? found : null
}
