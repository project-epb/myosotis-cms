import { GONE, ascii, bytes, concat, movedBy, u32, utf8, viewOf, type Edit } from './bytes'
import { attachmentEdits } from './attached'
import { readExif, writeExif } from './tiff'
import { readXmp, writeXmp } from './xmp'

const HAS_XMP = 0x04, HAS_EXIF = 0x08

export const isWebp = (b: Uint8Array) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP'

const chunk = (type: string, data: Uint8Array) => concat(bytes(type), u32(data.length).reverse(), data, new Uint8Array(data.length & 1))

export function webpEdits(b: Uint8Array): Edit[] | null {
  const v = viewOf(b), size = 8 + v.getUint32(4, true), stop = Math.min(size, b.length), edits: Edit[] = []
  let o = 12, flagsAt = 0, flags = 0, pixels = false, exif = readExif(GONE), found = false
  while (o + 8 <= stop) {
    const type = ascii(b, o, 4), data = o + 8, end = data + v.getUint32(o + 4, true)
    // Cut off after the picture: browsers still show it.
    if (end > stop) break
    const next = Math.min(end + (end - data & 1), stop)
    const replace = (by: Uint8Array | null, flag: number) => {
      // Without the extended header nobody may read them.
      const kept = by && flagsAt ? by : null
      if (kept) flags |= flag
      edits.push({ from: o, to: next, data: kept ?? GONE })
    }
    if (type === 'VP8X') { flagsAt = data; flags = b[data] & ~(HAS_XMP | HAS_EXIF) }
    else if (type === 'VP8 ' || type === 'VP8L' || type === 'ANMF') pixels = true
    else if (type === 'EXIF') {
      const tiff = found ? null : writeExif(exif = readExif(b.subarray(data + (ascii(b, data, 6) === 'Exif\0\0' ? 6 : 0), end)), false)
      found = true
      replace(tiff && chunk('EXIF', tiff), HAS_EXIF)
    } else if (type === 'XMP ') {
      const xmp = readXmp(utf8.read(b.subarray(data, end)))
      replace(xmp && chunk('XMP ', utf8.write(writeXmp(xmp))), HAS_XMP)
    } else if (type === 'C2PA') replace(null, 0)
    o = next
  }
  if (!pixels) return null
  if (o < stop) edits.push({ from: o, to: stop, data: GONE })
  if (flagsAt) edits.push({ from: flagsAt, to: flagsAt + 1, data: Uint8Array.of(flags) })
  edits.push({ from: 4, to: 8, data: u32(movedBy(edits)(stop) - 8).reverse() })
  return [...edits, ...attachmentEdits(b, stop, b.length, exif.known, false)]
}
