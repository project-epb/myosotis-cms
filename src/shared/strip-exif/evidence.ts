// Whether data in no known format tells where, when, with what or by whom a picture was taken.

/** Each long enough not to turn up by chance in megabytes of coded data. */
const SIGNS = [
  /[+-]\d{2,3}\.\d{3,}[+-]\d{2,3}\.\d{3,}/, // ISO 6709 coordinates
  /(?<!\d)(19|20)\d\d[:/.-](0[1-9]|1[0-2])[:/.-][0-3]\d/, // a date
  /(?<!\d)1\d{9}(\d{3}){0,2}(?!\d)/, // Unix time in s, ms or µs
  /latitude|longitude|location|manufacturer|serial.?num/i,
  /GPS[A-Z_][A-Za-z_]{2}|GPS\W{0,3}\d{1,3}\.\d\d|Exif\0\0|adobe:ns:meta|c2pa[.\0]/,
  /II\*\0\x08\0\0\0|MM\0\*\0\0\0\x08/, // a TIFF block
]

/** Read in slices: the text of a 50 MB file would be another 50 MB. */
const SLICE = 1 << 20, OVERLAP = 256

/** `known`: strings from the picture's own EXIF, like the model and serial numbers. */
export function tells(b: Uint8Array, from: number, to: number, known: string[]): boolean {
  const latin1 = new TextDecoder('latin1')
  for (let o = from; o < to; o += SLICE) {
    const text = latin1.decode(b.subarray(o, Math.min(o + SLICE + OVERLAP, to)))
    if (SIGNS.some(s => s.test(text)) || known.some(k => text.includes(k))) return true
  }
  return false
}
