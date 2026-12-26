import { GONE, ascii, bytes, concat, u32, utf8, viewOf, type Edit } from './bytes'
import { attachmentEdits } from './attached'
import { readExif, writeExif } from './tiff'
import { readXmp, writeXmp } from './xmp'

const crc32 = (b: Uint8Array) => {
  let c = ~0
  for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0) }
  return ~c >>> 0
}
const chunk = (type: string, data: Uint8Array) => { const body = concat(bytes(type), data); return concat(u32(data.length), body, u32(crc32(body))) }

const XMP = 'XML:com.adobe.xmp'
/** Text chunks converters copy EXIF, XMP and IPTC to; ImageMagick writes the coordinates once more as plain `exif:GPSLatitude`. */
const COPIED_TEXT = /^((Make|Model|Creation Time)$|(exif|tiff|xmp|iptc|photoshop):|Raw profile type (?!icc$|icm$))/i

export const isPng = (b: Uint8Array) => ascii(b, 0, 8) === '\x89PNG\r\n\x1a\n'

export function pngEdits(b: Uint8Array): Edit[] | null {
  const v = viewOf(b), edits: Edit[] = []
  let o = 8, pixels = false, exif = readExif(GONE), found = false
  while (o + 8 <= b.length) {
    const type = ascii(b, o + 4, 4), end = o + 12 + v.getUint32(o), data = o + 8
    const replace = (by: Uint8Array | null) => { edits.push({ from: o, to: end, data: by ?? GONE }) }
    if (type === 'IDAT' || type === 'fdAT') pixels = true
    // Cut off: browsers still show what there is of the image data.
    if (end > b.length) {
      if (!pixels) return null
      if (type !== 'IDAT' && type !== 'fdAT') edits.push({ from: o, to: b.length, data: GONE })
      return edits
    }
    if (type === 'eXIf') {
      const tiff = found ? null : writeExif(exif = readExif(b.subarray(data, end - 4)), false)
      found = true
      replace(tiff && chunk('eXIf', tiff))
    } else if (type === 'caBX') replace(null)
    else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const name = ascii(b, data, Math.min(80, end - 4 - data)).split('\0')[0]
      if (name === XMP) replace(xmpChunk(b.subarray(data, end - 4)))
      else if (COPIED_TEXT.test(name)) replace(null)
    }
    o = end
    if (type === 'IEND') return [...edits, ...attachmentEdits(b, o, b.length, exif.known, false)]
  }
  return pixels ? edits : null
}

/** The text follows the name, whether and how it is compressed, and two more strings. */
function xmpChunk(b: Uint8Array): Uint8Array | null {
  const at = b.indexOf(0, b.indexOf(0, XMP.length + 3) + 1) + 1
  const xmp = b[XMP.length + 1] === 0 ? readXmp(utf8.read(b.subarray(at))) : null
  return xmp && chunk('iTXt', concat(b.slice(0, at), utf8.write(writeXmp(xmp))))
}
