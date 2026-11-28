// Image dimensions from file headers, no decoding. Returns null for anything it cannot read; callers treat
// dimensions as optional. Formats: PNG, GIF, JPEG, WebP (VP8 / VP8L / VP8X), BMP, SVG (width/height or viewBox).

export interface Size { width: number, height: number }

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1]
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8)
const u24le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))

export function imageSize(b: Uint8Array, mime: string): Size | null {
  try {
    if (b.length > 24 && ascii(b, 1, 3) === 'PNG') return { width: u32be(b, 16), height: u32be(b, 20) }
    if (b.length > 10 && ascii(b, 0, 3) === 'GIF') return { width: u16le(b, 6), height: u16le(b, 8) }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) return jpeg(b)
    if (b.length > 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return webp(b)
    if (b.length > 26 && ascii(b, 0, 2) === 'BM') {
      const i32 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)
      return { width: Math.abs(i32(18)), height: Math.abs(i32(22)) }
    }
    if (mime.includes('svg')) return svg(new TextDecoder().decode(b.subarray(0, 4096)))
  } catch { /* truncated or malformed header */ }
  return null
}

function jpeg(b: Uint8Array): Size | null {
  let o = 2
  while (o + 9 < b.length) {
    if (b[o] !== 0xff) { o++; continue }
    const marker = b[o + 1]
    // Start-of-frame markers carry the size; C4 (DHT), C8 and CC are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(b, o + 5), width: u16be(b, o + 7) }
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue }
    o += 2 + u16be(b, o + 2)
  }
  return null
}

function webp(b: Uint8Array): Size | null {
  const chunk = ascii(b, 12, 4)
  if (chunk === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff }
  if (chunk === 'VP8L') {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8X') return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 }
  return null
}

function svg(text: string): Size | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0]
  if (!tag) return null
  const num = (name: string) => { const m = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([\\d.]+)(px)?\\s*["']`, 'i').exec(tag); return m ? Number(m[1]) : null }
  const w = num('width'), h = num('height')
  if (w && h) return { width: Math.round(w), height: Math.round(h) }
  const vb = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag)
  return vb ? { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) } : null
}
