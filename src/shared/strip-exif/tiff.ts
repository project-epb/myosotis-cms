import { ascii, bytes, concat, u16, u32, viewOf } from './bytes'

// EXIF is a TIFF block. What is worth keeping of one is written as a new, minimal block.

export interface Exif {
  /** 2–8; null when the picture is upright. */
  orientation: number | null
  /** How bright Apple's older gain maps get: maker note tags 0x21 and 0x30, a signed rational each. */
  headroom: [tag: number, value: Uint8Array][]
  /** What it says about camera and people, to look for elsewhere in the file. */
  known: string[]
}

const ORIENTATION = 0x0112, EXIF_IFD = 0x8769, MAKER_NOTE = 0x927c
/** Make, model, dates, artist, host computer, owner, serial numbers, lens, unique id. */
const IDENTIFYING = new Set([0x010f, 0x0110, 0x0132, 0x013b, 0x013c, 0x9003, 0x9004, 0xa420, 0xa430, 0xa431, 0xa434, 0xa435])
const APPLE = 'Apple iOS\0\0\x01MM', APPLE_HEADROOM = [0x21, 0x30]

interface Entry { tag: number, type: number, at: number, size: number }

/** The entries of the directory at `ifd`; values are found from the start of `b`. */
function entries(b: Uint8Array, ifd: number, little: boolean): Entry[] {
  const v = viewOf(b)
  if (ifd < 8 || ifd + 2 > b.length) return []
  const n = v.getUint16(ifd, little), out: Entry[] = []
  for (let i = 0; i < n && ifd + 14 + i * 12 <= b.length; i++) {
    const e = ifd + 2 + i * 12, type = v.getUint16(e + 2, little)
    const size = v.getUint32(e + 4, little) * ([0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type] ?? 1)
    const at = size > 4 ? v.getUint32(e + 8, little) : e + 8
    if (at + size <= b.length) out.push({ tag: v.getUint16(e, little), type, at, size })
  }
  return out
}

export function readExif(b: Uint8Array): Exif {
  const exif: Exif = { orientation: null, headroom: [], known: [] }
  const order = ascii(b, 0, 4), little = order === 'II*\0'
  if (b.length < 8 || (!little && order !== 'MM\0*')) return exif
  const v = viewOf(b), main = entries(b, v.getUint32(4, little), little)
  const sub = main.find(e => e.tag === EXIF_IFD), more = sub ? entries(b, v.getUint32(sub.at, little), little) : []
  const turned = main.find(e => e.tag === ORIENTATION)
  if (turned?.type === 3) {
    const o = v.getUint16(turned.at, little)
    if (o >= 2 && o <= 8) exif.orientation = o
  }
  for (const e of [...main, ...more]) {
    if (!IDENTIFYING.has(e.tag) || e.size > 256) continue
    const text = ascii(b, e.at, e.size).split('\0')[0].trim()
    // Shorter ones would be found in any compressed data.
    if (text.length > 3) exif.known.push(text)
  }
  const note = more.find(e => e.tag === MAKER_NOTE)
  if (note && ascii(b, note.at, APPLE.length) === APPLE) {
    const m = b.subarray(note.at, note.at + note.size)
    exif.headroom = entries(m, APPLE.length, false).filter(e => APPLE_HEADROOM.includes(e.tag) && e.type === 10 && e.size === 8).map(e => [e.tag, m.slice(e.at, e.at + 8)])
  }
  return exif
}

const entry = (tag: number, type: number, count: number, value: Uint8Array) => concat(u16(tag), u16(type), u32(count), value)
const directory = (list: Uint8Array[]) => concat(u16(list.length), ...list, u32(0))

/** A block with only the orientation and, for a picture with Apple's gain map, its headroom; null when there is neither. */
export function writeExif(exif: Exif, withHeadroom: boolean): Uint8Array | null {
  const headroom = withHeadroom ? exif.headroom : []
  if (!exif.orientation && !headroom.length) return null
  const main = exif.orientation ? [entry(ORIENTATION, 3, 1, concat(u16(exif.orientation), u16(0)))] : []
  if (!headroom.length) return concat(bytes('MM\0*'), u32(8), directory(main))
  // ImageIO recognises the maker note by its own signature; the make is not needed.
  const values = APPLE.length + 2 + headroom.length * 12 + 4
  const note = concat(bytes(APPLE), directory(headroom.map(([tag], i) => entry(tag, 10, 1, u32(values + i * 8)))), ...headroom.map(([, value]) => value))
  const sub = 8 + 2 + (main.length + 1) * 12 + 4
  return concat(bytes('MM\0*'), u32(8), directory([...main, entry(EXIF_IFD, 4, 1, u32(sub))]), directory([entry(MAKER_NOTE, 7, note.length, u32(sub + 18))]), note)
}
