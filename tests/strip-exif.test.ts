import { describe, expect, test } from 'bun:test'
import { stripExif } from '../src/shared/strip-exif'

type Part = Uint8Array | string | number[]
const raw = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
const join = (...parts: Part[]) => Uint8Array.from(parts.flatMap(p => [...(typeof p === 'string' ? raw(p) : p)]))
const u16 = (n: number) => [n >> 8 & 255, n & 255]
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 65535)]
const le16 = (n: number) => u16(n).reverse(), le32 = (n: number) => u32(n).reverse()
const text = (b: Uint8Array) => String.fromCharCode(...b)
const count = (b: Uint8Array, s: string) => text(b).split(s).length - 1
/** stripExif works in its argument, so tests hand it a copy. */
const strip = (b: Uint8Array) => stripExif(b.slice())

// Every sample tells its place in words, so that whatever is left of it can be found.
const SECRET = 'location: SECRET'

/** A little-endian TIFF block with an orientation, a model and a secret behind it, as cameras write them. */
const tiff = (orientation: number) => join('II*\0', le32(8), le16(2), le16(0x110), le16(2), le32(9), le32(38), le16(0x112), le16(3), le32(1), le32(orientation), le32(0), 'Phone 9X\0', SECRET)
/** What is left of it: big-endian, orientation only. */
const turned = (o: number) => join('MM\0*', u32(8), u16(1), u16(0x112), u16(3), u32(1), u16(o), u16(0), u32(0))

const NS = {
  Container: 'http://ns.google.com/photos/1.0/container/', Item: 'http://ns.google.com/photos/1.0/container/item/', GCamera: 'http://ns.google.com/photos/1.0/camera/',
  hdrgm: 'http://ns.adobe.com/hdr-gain-map/1.0/', tiff: 'http://ns.adobe.com/tiff/1.0/', HDRGainMap: 'http://ns.apple.com/HDRGainMap/1.0/',
}
const xmp = (attributes: string, inside = '') => `<?xpacket begin="" id="x"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${Object.entries(NS).map(([p, u]) => `xmlns:${p}="${u}"`).join(' ')} tiff:Model="${SECRET}" ${attributes}>${inside}<tiff:Artist>${SECRET}</tiff:Artist></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`

const seg = (marker: number, ...body: Part[]) => { const b = join(...body); return join([0xff, marker], u16(b.length + 2), b) }
const SOI = [0xff, 0xd8], EOI = [0xff, 0xd9]
const xmpSeg = (s: string) => seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0', s)
const jfif = seg(0xe0, 'JFIF\0'), icc = seg(0xe2, 'ICC_PROFILE\0', [1, 1], 'profile'), iso = seg(0xe2, 'urn:iso:std:iso:ts:21496:-1\0', [1, 2])
const scan = join(seg(0xda, [1, 2, 3]), [10, 0xff, 0, 20, 0xff, 0xd3, 30, 0xff, 0x3f, 40])
const rest = [seg(0xee, 'Adobe'), seg(0xfe, 'comment'), seg(0xdb, [1]), scan, seg(0xc4, [9]), scan, EOI]
const photo = (orientation: number, ...extra: Uint8Array[]) => join(SOI, jfif, seg(0xe1, 'Exif\0\0', tiff(orientation)), ...extra, icc, iso,
  seg(0xe4, SECRET), seg(0xec, 'PictureInfo ', SECRET), seg(0xed, 'Photoshop 3.0\0', SECRET), seg(0xfe, 'taken with Phone 9X'), ...rest)
const cleanPhoto = (orientation: number, ...extra: Uint8Array[]) => join(SOI, jfif, orientation > 1 ? seg(0xe1, 'Exif\0\0', turned(orientation)) : [], ...extra, icc, iso, ...rest)

const chunk = (type: string, ...body: Part[]) => { const b = join(type, ...body); return join(u32(b.length - 4), b, u32(Bun.hash.crc32(b))) }
const PNG = '\x89PNG\r\n\x1a\n'

const riff = (type: string, body: Uint8Array) => join(type, le32(body.length), body, body.length & 1 ? [0] : [])
const webpOf = (...chunks: Uint8Array[]) => { const b = join('WEBP', ...chunks); return join('RIFF', le32(b.length), b) }
const vp8x = (flags: number) => riff('VP8X', Uint8Array.from([flags, 0, 0, 0, 1, 0, 0, 1, 0, 0]))

const box = (type: string, ...body: Part[]) => { const b = join(...body); return join(u32(b.length + 8), type, b) }
const zeros = (n: number) => new Uint8Array(n)

/** A video track, and one with samples of its own kind; `mdat` comes first so that offsets are known. */
function video(...tracks: { kind: string, format: Uint8Array, sample: string }[]) {
  const ftyp = box('ftyp', 'mp42', u32(0)), samples = ['FRAMES', ...tracks.map(t => t.sample)], mdat = box('mdat', ...samples)
  const trak = (kind: string, format: Uint8Array, i: number) => {
    const at = ftyp.length + 8 + samples.slice(0, i).join('').length
    return box('trak', box('tkhd', u32(0), u32(77), u32(88), u32(i + 1)), box('mdia', box('mdhd', [1, 0, 0, 0], u32(0), u32(77), u32(0), u32(88), u32(600)), box('hdlr', u32(0), u32(0), kind),
      box('minf', box('stbl', box('stsd', u32(0), u32(1), format), box('stsc', u32(0), u32(1), u32(1), u32(1), u32(1)), box('stsz', u32(0), u32(0), u32(1), u32(samples[i].length)), box('stco', u32(0), u32(1), u32(at))))))
  }
  return join(ftyp, mdat, box('moov', box('mvhd', u32(0), u32(77), u32(88), u32(600)), trak('vide', box('avc1'), 0), ...tracks.map((t, i) => trak(t.kind, t.format, i + 1)),
    box('udta', box('\xa9xyz', '+12.5822+098.1183/ SECRET'), box('name', 'Main'))))
}
const cleanTimes = { mvhd: join(u32(0), zeros(8), u32(600)), tkhd: join(u32(0), zeros(8), u32(1)), mdhd: join([1, 0, 0, 0], zeros(16), u32(600)) }

const sefBlock = (type: number, name: string, data: Part) => join([0, 0], le16(type), le32(name.length), name, data)
function samsung(blocks: [number, string, Part][]) {
  const all = blocks.map(b => sefBlock(...b)), total = all.reduce((n, b) => n + b.length, 0)
  let at = 0
  const list = all.map((b, i) => { const e = join([0, 0], le16(blocks[i][0]), le32(total - at), le32(b.length)); at += b.length; return e })
  const dir = join('SEFH', le32(107), le32(all.length), ...list)
  return join(...all, dir, le32(dir.length), 'SEFT')
}
/** A video cleaned as part of a picture. */
const clean = (v: Uint8Array) => strip(join(cleanPhoto(1), v)).slice(cleanPhoto(1).length)

/** What a gallery finds: the directory's blocks by name. */
function readSamsung(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), dir = b.length - 8 - v.getUint32(b.length - 8, true)
  expect(text(b.slice(dir, dir + 4))).toBe('SEFH')
  return Object.fromEntries(Array.from({ length: v.getUint32(dir + 8, true) }, (_, i) => {
    const e = dir + 12 + i * 12, start = dir - v.getUint32(e + 4, true), n = v.getUint32(start + 4, true)
    return [text(b.slice(start + 8, start + 8 + n)), b.slice(start + 8 + n, start + v.getUint32(e + 8, true))]
  }))
}

/** A HEIC with a picture (item 1) between its EXIF in two extents (2) and its XMP (3), and a motion photo video at the end. */
function heic({ method = 0, packet = xmp('') } = {}) {
  const exif = join(u32(0), tiff(6)), pixels = raw('PIXELS'), notes = raw(packet)
  const infe = (id: number, type: string, more = '\0') => box('infe', [2, 0, 0, 0], u16(id), u16(0), type, more)
  const data = join(exif.slice(0, 10), pixels, exif.slice(10), notes)
  const build = (base: number) => {
    const extent = (at: number, size: number) => [...u32(base + at), ...u32(size)]
    const item = (id: number, ...extents: number[][]) => [...u16(id), ...u16(method), ...u16(0), ...u16(extents.length), ...extents.flat()]
    const iloc = box('iloc', [1, 0, 0, 0], [0x44, 0x00], u16(3), item(1, extent(10, pixels.length)), item(2, extent(0, 10), extent(10 + pixels.length, exif.length - 10)), item(3, extent(pixels.length + exif.length, notes.length)))
    const meta = box('meta', u32(0), box('iinf', u32(0), u16(3), infe(1, 'hvc1'), infe(2, 'Exif'), infe(3, 'mime', '\0application/rdf+xml\0')), iloc, method ? box('idat', data) : [])
    return [box('ftyp', 'heic', u32(0), 'mif1'), box('uuid', SECRET), meta]
  }
  const head = join(...build(0))
  return join(...build(method ? 0 : head.length + 8), box('mdat', method ? [] : data), box('mpvd', video()))
}

const samples: Record<string, Uint8Array> = {
  'jpeg': photo(6, xmpSeg(xmp(''))),
  'jpeg with attachments': join(photo(6), photo(1), video(), SECRET),
  'samsung': join(photo(6), samsung([[0xa01, 'Image_UTC_Data', '1714979289000'], [0xa30, 'MotionPhoto_Data', video()], [1, 'DualShot_1', photo(1)], [2, 'Note', SECRET]])),
  'png': join(PNG, chunk('IHDR', [1]), chunk('eXIf', tiff(6)), chunk('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0', xmp('')), chunk('IDAT', [1, 2]), chunk('tEXt', 'exif:GPSLatitude\0SECRET'), chunk('IEND')),
  'webp': webpOf(vp8x(0x2c), riff('ICCP', raw('icc')), riff('VP8L', raw('pixel')), riff('EXIF', tiff(6)), riff('XMP ', raw(xmp('')))),
  'heic': heic(),
  'video': join(video(), SECRET),
}

test.each(Object.entries(samples))('%s: whole, cut anywhere, or cleaned twice', (_, file) => {
  const once = strip(file)
  expect(text(once)).not.toContain('SECRET')
  expect(text(once)).not.toContain('Phone 9X')
  expect(strip(once)).toEqual(once)
  for (let n = 0; n < file.length; n++) {
    const cut = strip(file.slice(0, n))
    // A cut file is either left as it was or cleaned; never something in between.
    if (text(cut).includes('SECRET')) expect(text(cut) === text(file.slice(0, n))).toBe(true)
  }
})

describe('jpeg', () => {
  test('the picture, its colours, its orientation and its gain map data are left', () => {
    expect(strip(photo(6))).toEqual(cleanPhoto(6))
    expect(strip(photo(1))).toEqual(cleanPhoto(1))
  })
  test('a picture cut off in its data is still cleaned', () => {
    expect(strip(photo(1).slice(0, -8))).toEqual(cleanPhoto(1).slice(0, -8))
  })
  test('of what follows the picture only what tells something goes', () => {
    const plain = join(SOI, seg(0xdb, [1]), scan, EOI)
    expect(strip(join(plain, 'maker data', photo(8)))).toEqual(join(plain, 'maker data', cleanPhoto(8)))
    expect(strip(join(plain, 'at 2024-05-06T07:08', photo(8), 'more'))).toEqual(join(plain, cleanPhoto(8), 'more'))
    // The camera's model is known from the EXIF.
    expect(strip(join(photo(1), 'Phone 9X'))).toEqual(cleanPhoto(1))
    expect(strip(join(plain, 'Phone 9X'))).toEqual(join(plain, 'Phone 9X'))
  })
  test('unknown data that happens to hold the first bytes of a file stays', () => {
    const data = join('AB', [0xff, 0xd8, 0xff, 0x12, 0x34, 0x56], 'CD', [0x91, 0x02, 0x33, 0x44], 'ftyp', 'GPSx', zeros(9))
    expect(strip(join(photo(1), data))).toEqual(join(cleanPhoto(1), data))
  })
  test('an attached picture without an end would hide what follows it, so it goes', () => {
    expect(strip(join(cleanPhoto(1), photo(1).slice(0, -2), 'x'))).toEqual(cleanPhoto(1))
  })
  test('the list of pictures points at the cleaned ones', () => {
    const list = (first: number, size: number, offset: number) => seg(0xe2, 'MPF\0MM\0*', u32(8), u16(1), u16(0xb002), u16(7), u32(32), u32(26), u32(0), [0, 3, 0, 0], u32(first), u32(0), u32(0), u32(0), u32(size), u32(offset), u32(0))
    const length = list(0, 0, 0).length
    // Offsets count from behind `MPF\0`; the first picture's is 0.
    const whole = (picture: (l: Uint8Array) => Uint8Array, second: Uint8Array) => { const n = picture(zeros(length)).length, base = text(picture(raw('#'.repeat(length)))).indexOf('#') + 8; return join(picture(list(n, second.length, n + 5 - base)), 'padds', second) }
    expect(strip(whole(l => photo(6, l), photo(1)))).toEqual(whole(l => cleanPhoto(6, l), cleanPhoto(1)))
  })
  test('XMP keeps what attachments need, with their new lengths', () => {
    const movie = video(), item = (s: string, n: number, more = '') => `<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="${s}" Item:Length="${n}"${more}/></rdf:li>`
    const packet = (gain: number) => xmp('GCamera:MotionPhoto="1" GCamera:HdrPlusMakernote="SECRET" hdrgm:Version="1.0"', `<Container:Directory><rdf:Seq>${item('Primary', 0, ' Item:Padding="3"')}${item('GainMap', gain)}${item('MotionPhoto', movie.length)}</rdf:Seq></Container:Directory>`)
    const out = text(strip(join(photo(1, xmpSeg(packet(photo(1).length))), 'pad', photo(1), movie)))
    expect(out).toContain('GCamera:MotionPhoto="1"')
    expect(out).toContain('hdrgm:Version="1.0"')
    expect(out).not.toMatch(/tiff:|Makernote/)
    expect([...out.matchAll(/Item:(Length|Padding)="(\d+)"/g)].map(m => Number(m[2]))).toEqual([0, 3, cleanPhoto(1).length, movie.length])
  })
  test('items written as elements', () => {
    const item = (s: string, n: number) => `<rdf:li><Container:Item rdf:parseType="Resource"><Item:Length>${n}</Item:Length><Item:Semantic>${s}</Item:Semantic></Container:Item></rdf:li>`
    const out = text(strip(join(photo(1, xmpSeg(xmp('', `<Container:Directory><rdf:Seq>${item('Primary', 0)}${item('GainMap', photo(6).length)}</rdf:Seq></Container:Directory>`))), photo(6))))
    expect([...out.matchAll(/<Item:Length>(\d+)</g)].map(m => Number(m[1]))).toEqual([0, cleanPhoto(6).length])
  })
  test('the older offset counts from the end, where something may be removed', () => {
    const movie = video(), file = join(photo(1, xmpSeg(xmp(`GCamera:MicroVideo="1" GCamera:MicroVideoOffset="${movie.length + SECRET.length}"`))), movie, SECRET)
    expect(text(strip(file))).toContain(`GCamera:MicroVideoOffset="${movie.length}"`)
  })
  test('the brightness of Apple gain maps is kept with them, and only with them', () => {
    const note = join('Apple iOS\0\0\x01MM', u16(2), u16(0x11), u16(2), u32(7), u32(44), u16(0x21), u16(10), u32(1), u32(51), u32(0), 'SECRET\0', u32(4), u32(5))
    const exif = join('MM\0*', u32(8), u16(1), u16(0x8769), u16(4), u32(1), u32(26), u32(0), u16(1), u16(0x927c), u16(7), u32(note.length), u32(44), u32(0), note)
    const picture = join(SOI, seg(0xe1, 'Exif\0\0', exif), scan, EOI)
    const gainMap = join(SOI, xmpSeg(xmp('HDRGainMap:HDRGainMapVersion="65536"', '').replace('<tiff:Artist>', '<apdi:AuxiliaryImageType xmlns:apdi="http://ns.apple.com/pixeldatainfo/1.0/">urn:com:apple:photo:2020:aux:hdrgainmap</apdi:AuxiliaryImageType><tiff:Artist>')), scan, EOI)
    const out = strip(join(picture, gainMap))
    expect(count(out, 'Apple iOS')).toBe(1)
    expect(text(out)).toContain(text(join(u32(4), u32(5))))
    expect(text(out)).not.toContain('SECRET')
    expect(strip(out)).toEqual(out)
    expect(strip(picture)).toEqual(join(SOI, scan, EOI))
  })
})

test('samsung: blocks that tell something are cleared and unlisted, the others stay where they were', () => {
  const movie = video(), inner = photo(6)
  const file = join(cleanPhoto(1), samsung([[0xa01, 'Image_UTC_Data', '1714979289000'], [0xaa1, 'MCC_Data', '520'], [0xa30, 'MotionPhoto_Data', movie], [0xa31, 'MotionPhoto_Version', 'mpv3'], [1, 'DualShot_1', inner]])), out = strip(file)
  expect(out.length).toBe(file.length)
  const blocks = readSamsung(out)
  expect(Object.keys(blocks)).toEqual(['MotionPhoto_Data', 'MotionPhoto_Version', 'DualShot_1'])
  expect(blocks.MotionPhoto_Data).toEqual(clean(movie))
  expect(text(blocks.MotionPhoto_Version)).toBe('mpv3')
  expect(blocks.DualShot_1).toEqual(join(cleanPhoto(6), zeros(inner.length - cleanPhoto(6).length)))
  expect(count(out, '520')).toBe(0)
})

describe('png', () => {
  test('text chunks holding EXIF or XMP go, others stay', () => {
    const title = chunk('tEXt', 'Title\0exif: a word'), profile = chunk('zTXt', 'Raw profile type icc\0\0x'), body = [chunk('IHDR', [1]), title, profile, chunk('IDAT', [1])]
    const file = join(PNG, ...body, chunk('eXIf', tiff(8)), chunk('zTXt', 'Raw profile type exif\0\0x'), chunk('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0', xmp('')), chunk('IEND'), 'after')
    expect(strip(file)).toEqual(join(PNG, ...body, chunk('eXIf', turned(8)), chunk('IEND'), 'after'))
  })
  test('XMP with fields the picture needs is written anew', () => {
    const out = text(strip(join(PNG, chunk('IHDR', [1]), chunk('iTXt', 'XML:com.adobe.xmp\0\0\0en\0\0', xmp('hdrgm:Version="1.0"')), chunk('IDAT', [1]), chunk('IEND'))))
    expect(out).toContain('XML:com.adobe.xmp\0\0\0en\0\0<x:xmpmeta')
    expect(out).toContain('hdrgm:Version="1.0"')
    expect(out).not.toContain('SECRET')
  })
})

test('webp: the header and the length agree with the chunks left', () => {
  expect(strip(samples.webp)).toEqual(webpOf(vp8x(0x28), riff('ICCP', raw('icc')), riff('VP8L', raw('pixel')), riff('EXIF', turned(6))))
  expect(strip(webpOf(vp8x(0x1c), riff('EXIF', tiff(1)), riff('VP8L', raw('pixel'))))).toEqual(webpOf(vp8x(0x10), riff('VP8L', raw('pixel'))))
})

test.each(['jpeg', 'png', 'webp'])('%s: cut off behind the picture, where it still shows, it is cleaned', name => {
  const file = { jpeg: join(photo(6), photo(6)), png: join(PNG, chunk('IHDR', [1]), chunk('IDAT', [1]), chunk('eXIf', tiff(6)), chunk('tEXt', 'exif:Model\0SECRET')), webp: samples.webp }[name]!
  expect(text(strip(file.slice(0, -2)))).not.toContain('SECRET')
})

describe('heic', () => {
  test('nothing moves: metadata is written over where it is, and the attached video cleaned in place', () => {
    const file = heic(), out = strip(file)
    expect(out.length).toBe(file.length)
    expect(text(out).indexOf('PIXELS')).toBe(text(file).indexOf('PIXELS'))
    expect(text(out)).toContain(text(box('mpvd', clean(video()))))
    expect(text(out)).toContain(text(turned(6)).slice(6))
  })
  test('items kept in idat', () => {
    const out = strip(heic({ method: 1 }))
    expect(text(out)).not.toContain('SECRET')
    expect(text(out)).toContain('PIXELS')
  })
  test('XMP that describes a gain map stays, padded to its old length', () => {
    const packet = xmp('HDRGainMap:HDRGainMapVersion="65536"'), out = text(strip(heic({ packet }))), at = out.indexOf('<x:xmpmeta')
    expect(out.slice(at, at + packet.length)).toMatch(/HDRGainMap:HDRGainMapVersion="65536".*<\/x:xmpmeta> +$/)
  })
  test('a file whose items cannot be located is left alone', () => {
    const odd = heic({ method: 2 })
    expect(strip(odd)).toEqual(odd)
  })
})

describe('the video of a motion photo', () => {
  test('times and places are cleared without moving anything', () => {
    const v = video(), out = clean(v)
    expect(out.length).toBe(v.length)
    for (const [type, body] of Object.entries(cleanTimes)) expect(text(out)).toContain(text(box(type, body)))
    expect(text(out)).toContain(text(join(box('free', zeros(25)), box('name', 'Main'))))
    expect(text(out)).toContain('FRAMES')
  })
  test('a track of positions goes with its samples, one a motion photo needs stays', () => {
    const mett = (mime: string) => box('mett', zeros(8), '\0', mime, '\0')
    const out = text(clean(video({ kind: 'meta', format: box('gpmd', zeros(8)), sample: 'BINARYGPS' }, { kind: 'meta', format: mett('application/motionphoto-image-meta'), sample: 'STILL' }, { kind: 'sbtl', format: box('tx3g'), sample: 'GPS_1 2024-05-06' })))
    expect(out).toContain('FRAMES' + '\0'.repeat(9) + 'STILL' + '\0'.repeat(16))
    expect(out.split('trak').length - 1).toBe(2)
  })
  test('of QuickTime keys those that change playback stay, renumbered', () => {
    const keys = ['com.apple.quicktime.location.ISO6709', 'com.android.capture.fps', 'com.apple.quicktime.model'], value = (i: number, s: string) => box(text(Uint8Array.from(u32(i))), box('data', u32(1), u32(0), s))
    const meta = (k: string[], v: string[], pad: Part = []) => box('meta', box('hdlr', u32(0), u32(0), 'mdta'), box('keys', u32(0), u32(k.length), ...k.map(x => box('mdta', x))), box('ilst', ...v.map((x, i) => value(i + 1, x))), pad)
    const wrap = (m: Uint8Array) => join(box('ftyp', 'qt  ', u32(0)), box('moov', m)), before = meta(keys, ['+12.5+098.1/', '240', 'Phone']), after = meta([keys[1]], ['240'])
    expect(clean(wrap(before))).toEqual(wrap(meta([keys[1]], ['240'], box('free', zeros(before.length - after.length - 8)))))
  })
  test('one that cannot be read to the end goes', () => {
    expect(clean(join(box('ftyp', 'mp42', u32(0)), box('moov', box('trak', u32(5)))))).toEqual(zeros(0))
  })
})

describe('a video of its own', () => {
  test('is cleaned as the one of a motion photo', () => {
    expect(strip(video())).toEqual(clean(video()))
  })
  test('one cut off in its samples keeps what is left of them', () => {
    const front = join(box('ftyp', 'mp42', u32(0)), box('moov', box('mvhd', u32(0), u32(77), u32(88)), box('trak', box('mdia', box('hdlr', u32(0), u32(0), 'vide')))))
    const cut = join(front, u32(9000), 'mdat', '2024-05-06 SAMPLES')
    expect(text(strip(cut))).toEndWith('mdat2024-05-06 SAMPLES')
    expect(text(strip(cut))).toContain(text(box('mvhd', u32(0), zeros(8))))
  })
  test('music, raw photos and videos that cannot be read are left alone', () => {
    const song = join(box('ftyp', 'M4A ', u32(0)), box('moov', box('mvhd', u32(0), u32(77), u32(88)), box('udta', box('\xa9ART', 'Singer'))))
    const raw3 = video(); raw3.set(raw('crx '), 8)
    for (const file of [song, raw3, join(box('ftyp', 'mp42', u32(0)), box('moov', box('trak', u32(5))))]) expect(strip(file)).toEqual(file.slice())
  })
})
