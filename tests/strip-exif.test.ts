import { describe, expect, test } from 'bun:test'
import { stripExif } from '../src/shared/strip-exif'

const raw = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
const join = (...parts: (Uint8Array | string | number[])[]) => Uint8Array.from(parts.flatMap(p => [...(typeof p === 'string' ? raw(p) : p)]))
const u16 = (n: number) => [n >> 8 & 255, n & 255]
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 65535)]
const le32 = (n: number) => u32(n).reverse()
const text = (b: Uint8Array) => String.fromCharCode(...b)
/** stripExif works in its argument, so tests hand it a copy. */
const strip = (b: Uint8Array) => stripExif(b.slice())

/** A little-endian TIFF block with an orientation and a secret behind it, as cameras write them. */
const tiff = (orientation: number, secret = 'SECRET-PLACE') => join('II*\0', le32(8), [1, 0], [0x12, 1, 3, 0], le32(1), [orientation, 0, 0, 0], le32(0), secret)
/** What is left of it: big-endian, orientation only. */
const turned = (o: number) => join('MM\0*', u32(8), u16(1), u16(0x112), u16(3), u32(1), u16(o), u16(0), u32(0))

const seg = (marker: number, ...body: (Uint8Array | string | number[])[]) => { const b = join(...body); return join([0xff, marker], u16(b.length + 2), b) }
const SOI = [0xff, 0xd8], EOI = [0xff, 0xd9]
const icc = seg(0xe2, 'ICC_PROFILE\0', [1, 1], 'profile')
const scan = join(seg(0xda, [1, 2, 3]), [10, 0xff, 0, 20, 0xff, 0xd3, 30, 0xff, 0x3f, 40])
const photo = (orientation: number) => join(SOI, seg(0xe0, 'JFIF\0'), seg(0xe1, 'Exif\0\0', tiff(orientation)), seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0SECRET'), icc,
  seg(0xe2, 'MPF\0SECRET'), seg(0xec, 'PictureInfo SECRET'), seg(0xed, 'Photoshop 3.0\0SECRET'), seg(0xee, 'Adobe'), seg(0xfe, 'comment'), seg(0xdb, [1]), scan, seg(0xc4, [9]), scan, EOI)
const jpegRest = [seg(0xee, 'Adobe'), seg(0xfe, 'comment'), seg(0xdb, [1]), scan, seg(0xc4, [9]), scan, EOI]

const crc = (b: Uint8Array) => Bun.hash.crc32(b)
const chunk = (type: string, ...body: (Uint8Array | string | number[])[]) => { const b = join(type, ...body); return join(u32(b.length - 4), b, u32(crc(b))) }
const PNG = '\x89PNG\r\n\x1a\n'

const riff = (type: string, body: Uint8Array) => join(type, le32(body.length), body, body.length & 1 ? [0] : [])
const webpOf = (...chunks: Uint8Array[]) => { const b = join('WEBP', ...chunks); return join('RIFF', le32(b.length), b) }

const box = (type: string, ...body: (Uint8Array | string | number[])[]) => { const b = join(...body); return join(u32(b.length + 8), type, b) }
/** A HEIC with a picture (item 1) between its EXIF in two extents (2) and its XMP (3), and a motion photo video at the end. */
function heic({ orientation = 6, method = 0 } = {}) {
  const exif = join(u32(0), tiff(orientation)), xmp = raw('<x>SECRET</x>'), pixels = raw('PIXELS')
  const infe = (id: number, type: string, rest = '\0') => box('infe', [2, 0, 0, 0], u16(id), u16(0), type, rest)
  const data = join(exif.slice(0, 10), pixels, exif.slice(10), xmp)
  const build = (base: number) => {
    const extent = (at: number, size: number) => [...u32(base + at), ...u32(size)]
    const item = (id: number, ...extents: number[][]) => [...u16(id), ...u16(method), ...u16(0), ...u16(extents.length), ...extents.flat()]
    const iloc = box('iloc', [1, 0, 0, 0], [0x44, 0x00], u16(3), item(1, extent(10, pixels.length)), item(2, extent(0, 10), extent(10 + pixels.length, exif.length - 10)), item(3, extent(pixels.length + exif.length, xmp.length)))
    const meta = box('meta', u32(0), box('iinf', u32(0), u16(3), infe(1, 'hvc1'), infe(2, 'Exif'), infe(3, 'mime', '\0application/rdf+xml\0')), iloc, method ? box('idat', data) : [])
    return [box('ftyp', 'heic', u32(0), 'mif1'), box('uuid', 'SECRET'), meta]
  }
  const head = join(...build(0))
  return join(...build(method ? 0 : head.length + 8), box('mdat', method ? [] : data), box('mpvd', 'SECRET'))
}

const samples: Record<string, Uint8Array> = {
  jpeg: photo(6),
  png: join(PNG, chunk('IHDR', [1]), chunk('eXIf', tiff(6)), chunk('IDAT', [1, 2]), chunk('tEXt', 'exif:GPSLatitude\0SECRET'), chunk('IEND')),
  webp: webpOf(riff('VP8X', Uint8Array.from([0x2c, 0, 0, 0, 1, 0, 0, 1, 0, 0])), riff('ICCP', raw('icc')), riff('VP8L', raw('pixel')), riff('EXIF', tiff(6)), riff('XMP ', raw('SECRET'))),
  heic: heic(),
}

test.each(Object.entries(samples))('%s: whole, cut anywhere, or cleaned twice', (_, file) => {
  const once = strip(file)
  expect(text(once)).not.toContain('SECRET')
  expect(strip(once)).toEqual(once)
  for (let n = 0; n < file.length; n++) {
    const cut = strip(file.slice(0, n))
    // A cut file is either left as it was or cleaned; never something in between.
    if (text(cut).includes('SECRET')) expect(cut).toEqual(file.slice(0, n))
  }
})

describe('jpeg', () => {
  test('only the picture, its colours and its orientation are left', () => {
    expect(strip(photo(6))).toEqual(join(SOI, seg(0xe0, 'JFIF\0'), seg(0xe1, 'Exif\0\0', turned(6)), icc, ...jpegRest))
    expect(strip(photo(1))).toEqual(join(SOI, seg(0xe0, 'JFIF\0'), icc, ...jpegRest))
  })
  test('what follows the picture goes, whether or not the picture itself has anything', () => {
    const plain = join(SOI, seg(0xdb, [1]), scan, EOI)
    expect(strip(join(plain, photo(1)))).toEqual(plain)
    expect(strip(join(plain, 'ftypmp42 SECRET'))).toEqual(plain)
  })
  test('a picture cut off in its data is still cleaned', () => {
    const cut = photo(1).slice(0, -8)
    expect(strip(cut)).toEqual(join(SOI, seg(0xe0, 'JFIF\0'), icc, ...jpegRest).slice(0, -8))
  })
  test('an orientation in a damaged IFD is not trusted', () => {
    const damaged = tiff(6); damaged[8] = 200
    expect(text(strip(join(SOI, seg(0xe1, 'Exif\0\0', damaged), scan, EOI)))).not.toContain('Exif')
  })
})

test('png: text chunks holding EXIF or XMP go, others stay', () => {
  const title = chunk('tEXt', 'Title\0exif: a word'), profile = chunk('zTXt', 'Raw profile type icc\0\0x'), body = [chunk('IHDR', [1]), title, profile, chunk('IDAT', [1])]
  const file = join(PNG, ...body, chunk('eXIf', tiff(8)), chunk('zTXt', 'Raw profile type exif\0\0x'), chunk('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0x'), chunk('IEND'), 'after')
  expect(strip(file)).toEqual(join(PNG, ...body, chunk('eXIf', turned(8)), chunk('IEND')))
})

describe('webp', () => {
  const vp8x = (flags: number) => riff('VP8X', Uint8Array.from([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]))
  test('the header and the length agree with the chunks left', () => {
    expect(strip(samples.webp)).toEqual(webpOf(vp8x(0x28), riff('ICCP', raw('icc')), riff('VP8L', raw('pixel')), riff('EXIF', turned(6))))
    expect(strip(webpOf(vp8x(0x1c), riff('EXIF', tiff(1)), riff('VP8L', raw('pixel'))))).toEqual(webpOf(vp8x(0x10), riff('VP8L', raw('pixel'))))
  })
})

test.each(['jpeg', 'png', 'webp'])('%s: cut off behind the picture, where it still shows, it is cleaned', name => {
  const file = { jpeg: join(photo(6), photo(6)), png: join(PNG, chunk('IHDR', [1]), chunk('IDAT', [1]), chunk('eXIf', tiff(6)), chunk('tEXt', 'exif:Model\0SECRET')), webp: samples.webp }[name]!
  expect(text(strip(file.slice(0, -2)))).not.toContain('SECRET')
})

describe('heic', () => {
  test('nothing moves: items are blanked where they are, other boxes emptied or cut off', () => {
    const file = heic(), out = strip(file)
    expect(out.length).toBe(file.length - box('mpvd', 'SECRET').length)
    expect(text(out).indexOf('PIXELS')).toBe(text(file).indexOf('PIXELS'))
    expect(text(out)).toContain('free')
    expect(text(out)).toContain(text(turned(6)).slice(6))
  })
  test('items kept in idat', () => {
    const out = strip(heic({ method: 1 }))
    expect(text(out)).not.toContain('SECRET')
    expect(text(out)).toContain('PIXELS')
  })
  test('a file whose items cannot be located is left alone', () => {
    const odd = heic({ method: 2 })
    expect(strip(odd)).toEqual(odd)
  })
  test('other files in the same container are not touched', () => {
    const video = join(box('ftyp', 'mp42', u32(0), 'isom'), box('uuid', 'SECRET'), box('mdat', 'x'))
    expect(strip(video)).toEqual(video)
  })
})
