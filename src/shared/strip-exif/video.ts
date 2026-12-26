import { GONE, ascii, boxAt, boxesIn, bytes, concat, freed, u32, viewOf, type Box, type Edit } from './bytes'
import { tells } from './evidence'

// MP4 and MOV, uploaded as such or attached to a motion photo. Everything is overwritten in place: samples are found by
// absolute offsets, and motion photos are found by their distance from the end of the file.

/** Boxes a file is made of; anything else at the top ends the video (Samsung and others append data of their own). */
const TOP = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'uuid', 'moof', 'mfra', 'sidx', 'styp', 'meta', 'udta', 'pnot', 'PICT', 'prft', 'emsg'])
const PLAYED = new Set(['ftyp', 'moov', 'mdat', 'wide', 'moof', 'mfra', 'sidx', 'styp'])

/** The type box is small. Its name alone also turns up by chance in long data. */
export const isVideo = (b: Uint8Array, o: number) => o + 8 <= b.length && ascii(b, o + 4, 4) === 'ftyp' && viewOf(b).getUint32(o) < 1024

/** The edits for the video at `from`, where it ends and whether it has pictures; null when it is too broken or unusual to be sure of. */
export function videoEdits(b: Uint8Array, from: number, stop: number, known: string[]): { end: number, pictures: boolean, edits: Edit[] } | null {
  try {
    const top: Box[] = []
    let end = from
    for (let x = boxAt(b, end, stop); x && TOP.has(x.type); x = boxAt(b, end, stop)) { top.push(x); end = x.end }
    const moov = top.find(x => x.type === 'moov')
    if (!moov) return null
    const fragmented = top.some(x => x.type === 'moof')
    const edits = top.filter(x => !PLAYED.has(x.type)).flatMap(freed)
    const pictures = boxesIn(b, moov.body, moov.end).some(x => x.type === 'trak' && kindOf(b, x) === 'vide')
    return { end, pictures, edits: [...edits, ...movieEdits(b, moov, from, fragmented, known)] }
  } catch { return null }
}

/** The edits inside a `moov` box; throws when it is broken. HEIC sequences have one too. `base`: where its file starts, which samples are counted from. */
export function movieEdits(b: Uint8Array, moov: Box, base: number, fragmented: boolean, known: string[]): Edit[] {
  const edits: Edit[] = []
  const visit = (parent: Box) => {
    for (const x of boxesIn(b, parent.body, parent.end)) {
      if (x.type === 'cmov') throw new RangeError('compressed movie header')
      if (x.type === 'mvhd' || x.type === 'tkhd' || x.type === 'mdhd') {
        // Created and modified: 64-bit in version 1.
        edits.push({ from: x.body + 4, to: x.body + (b[x.body] === 1 ? 20 : 12), data: 0 })
      } else if (x.type === 'trak') {
        const samples = keepsTrack(b, x, base, known) ? null : sampleRanges(b, x, base)
        if (!samples) { visit(x); continue }
        if (fragmented) throw new RangeError('samples outside the movie header')
        edits.push(...freed(x), ...samples)
      } else if (x.type === 'mdia') visit(x)
      else if (x.type === 'udta') edits.push(...userDataEdits(b, x, known))
      else if (x.type === 'meta') edits.push(...metaEdits(b, x, known))
      else if (x.type === 'uuid' && !(ascii(b, x.body, 16) === SPHERICAL && !tells(b, x.body + 16, x.end, known))) edits.push(...freed(x))
    }
  }
  visit(moov)
  return edits
}
/** How a 360° video is to be shown. */
const SPHERICAL = '\xff\xcc\x82\x63\xf8\x55\x4a\x93\x88\x14\x58\x7a\x02\x52\x1f\xdd'

// ---- tracks ----

/** The box down a path of types, null when a step is missing. */
function inside(b: Uint8Array, x: Box, ...path: string[]): Box | null {
  let at: Box | undefined = x
  for (const type of path) at = at && boxesIn(b, at.body, at.end).find(c => c.type === type)
  return at ?? null
}

/** What a track holds: `vide`, `soun`, `meta`… */
function kindOf(b: Uint8Array, trak: Box): string {
  const hdlr = inside(b, trak, 'mdia', 'hdlr')
  return hdlr ? ascii(b, hdlr.body + 8, 4) : ''
}

const SHOWN = new Set(['vide', 'soun', 'auxv', 'pict']), WRITTEN = new Set(['sbtl', 'subt', 'text', 'clcp', 'tmcd'])

/** Action cameras and drones record their position in tracks of their own, or as subtitles. */
function keepsTrack(b: Uint8Array, trak: Box, base: number, known: string[]): boolean {
  const kind = kindOf(b, trak), stsd = inside(b, trak, 'mdia', 'minf', 'stbl', 'stsd')
  if (SHOWN.has(kind)) return true
  if (WRITTEN.has(kind)) return !sampleRanges(b, trak, base).some(r => tells(b, r.from, r.to, known))
  if (kind !== 'meta' || !stsd) return false
  const text = ascii(b, stsd.body, Math.min(stsd.end - stsd.body, 4096))
  // Timed metadata names its keys here, a motion photo its type.
  return text.slice(12, 16) === 'mebx' ? !/location|gps|date|model|make|serial/i.test(text) : /application\/(motionphoto|microvideo)-/.test(text)
}

/** Where a track's samples are, as edits that clear them. */
function sampleRanges(b: Uint8Array, trak: Box, base: number): Edit[] {
  const v = viewOf(b), stbl = inside(b, trak, 'mdia', 'minf', 'stbl')
  const table = (type: string) => stbl && inside(b, stbl, type)
  const stsc = table('stsc'), stsz = table('stsz'), stco = table('stco'), co64 = table('co64'), chunks = stco ?? co64
  if (!stsc || !stsz || !chunks) throw new RangeError('no sample table')
  const fixed = v.getUint32(stsz.body + 4), runs = v.getUint32(stsc.body + 4), n = v.getUint32(chunks.body + 4), out: Edit[] = []
  for (let c = 0, run = 0, sample = 0; c < n; c++) {
    while (run + 1 < runs && v.getUint32(stsc.body + 8 + (run + 1) * 12) <= c + 1) run++
    const count = v.getUint32(stsc.body + 8 + run * 12 + 4), from = base + (stco ? v.getUint32(stco.body + 8 + c * 4) : Number(v.getBigUint64(co64!.body + 8 + c * 8)))
    let size = fixed * count
    if (!fixed) for (let i = 0; i < count; i++) size += v.getUint32(stsz.body + 12 + sample++ * 4)
    if (size) out.push({ from, to: from + size, data: 0 })
  }
  return out
}

// ---- user data ----

/** Chapters, a track's name and playback flags. */
const USER = new Set(['chpl', 'name', 'LOOP', 'AllF', 'SelO'])

function userDataEdits(b: Uint8Array, udta: Box, known: string[]): Edit[] {
  // QuickTime may end the list with 32 zero bits.
  const zero = udta.end - udta.body >= 4 && viewOf(b).getUint32(udta.end - 4) === 0 && !fits(b, udta.body, udta.end)
  return boxesIn(b, udta.body, udta.end - (zero ? 4 : 0)).flatMap(x =>
    x.type === 'meta' ? metaEdits(b, x, known) : USER.has(x.type) && !tells(b, x.body, x.end, known) ? [] : freed(x))
}
const fits = (b: Uint8Array, from: number, to: number) => { try { boxesIn(b, from, to); return true } catch { return false } }

/** Slow motion, and how a live photo plays. */
const KEYS = /^com\.(android\.capture\.fps|apple\.quicktime\.(full-frame-rate-playback-intent|live-photo\..*))$/
/** iTunes-style: title, album, genre, lyrics, cover, description, numbering, show, playback. */
const TUNES = new Set(['\xa9nam', '\xa9alb', '\xa9gen', '\xa9lyr', 'covr', 'desc', 'ldes', 'sdes', 'trkn', 'disk', 'tmpo', 'cpil', 'pgap', 'stik', 'tvsh', 'tvsn', 'tves', 'rtng', 'hdvd'])

function metaEdits(b: Uint8Array, meta: Box, known: string[]): Edit[] {
  // MP4 puts a version before the children, QuickTime does not.
  const from = meta.body + (ascii(b, meta.body + 4, 4) === 'hdlr' ? 0 : 4)
  const children = boxesIn(b, from, meta.end), child = (type: string) => children.find(x => x.type === type)
  const hdlr = child('hdlr'), keys = child('keys'), ilst = child('ilst')
  if (!hdlr || !ilst) return freed(meta)
  const items = boxesIn(b, ilst.body, ilst.end)
  if (!keys) return items.filter(x => !TUNES.has(x.type) || tells(b, x.body, x.end, known)).flatMap(freed)

  // An item's type is the number of its key, from 1. Dropping keys renumbers the rest, so both lists are written anew.
  const names = boxesIn(b, keys.body + 8, keys.end)
  const left = items.map(item => ({ item, key: names[viewOf(b).getUint32(item.start + 4) - 1] }))
    .filter(({ item, key }) => key && KEYS.test(ascii(b, key.body, key.end - key.body)) && !tells(b, item.body, item.end, known))
  if (!left.length) return freed(meta)
  if (left.length === items.length && left.length === names.length && children.length === 3) return []
  const box = (type: string, ...body: Uint8Array[]) => { const all = concat(...body); return concat(u32(all.length + 8), bytes(type), all) }
  const next = concat(b.slice(hdlr.start, hdlr.end),
    box('keys', u32(0), u32(left.length), ...left.map(({ key }) => b.slice(key.start, key.end))),
    box('ilst', ...left.map(({ item }, i) => concat(u32(item.end - item.start), u32(i + 1), b.slice(item.body, item.end)))))
  const room = meta.end - from - next.length
  return [{ from, to: meta.end, data: concat(next, room ? box('free', new Uint8Array(room - 8)) : GONE) }]
}
