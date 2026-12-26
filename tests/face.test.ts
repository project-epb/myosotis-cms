import { describe, expect, test } from 'bun:test'
import { COVER_FROM_BODY, COVER_FROM_PAGE, cropPosition, isFace, ownCoverPosition, storedPosition, type Face } from '../src/shared/model'
import { galleryCover } from '../src/shared/view'
import { findFace, readCascade } from '../src/client/face/detect'

/** What a browser makes of a crop position in a box: the picture's offset, in pixels, and the size it is drawn at. */
function shown(position: string, [w, h]: number[], [pw, ph]: number[]) {
  const scale = Math.max(w / pw, h / ph), drawn = [pw * scale, ph * scale]
  const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(v, hi))
  const js = position.replace(/([\d.]+)cqw/g, (_, n) => String(n * w / 100)).replace(/([\d.]+)cqh/g, (_, n) => String(n * h / 100)).replace(/0px/g, '0').replace(/max\(/g, 'Math.max(')
  // The two halves are separated by the one space outside brackets.
  let depth = 0
  const cut = [...js].findIndex(c => { depth += c === '(' ? 1 : c === ')' ? -1 : 0; return c === ' ' && !depth })
  const run = (s: string) => new Function('clamp', `return ${s}`)(clamp) as number
  return { left: run(js.slice(0, cut)), top: run(js.slice(cut + 1)), drawn }
}
/** A square face of `size` pixels at x, y. */
const faceAt = (x: number, y: number, size: number, [w, h]: number[]): Face => [x / w, y / h, size / w, size / h]

describe('where a picture is cropped', () => {
  const tall = [900, 1600], boxes = [[1400, 224], [390, 160], [2560, 224], [192, 240], [300, 190], [240, 600]]
  test('the face is in the middle of a banner of any width', () => {
    const face = faceAt(500, 300, 150, tall)
    for (const box of boxes.slice(0, 3)) {
      const { left, top, drawn } = shown(cropPosition('banner', null, face), box, tall)
      expect(top + drawn[1] * 375 / 1600).toBeCloseTo(box[1] / 2, 0)
      expect(left).toBeCloseTo(0, 5)
    }
  })
  test('a box is always covered, and the face stays in it, wherever the face is', () => {
    for (const picture of [tall, [1600, 900], [1000, 1000]]) for (const place of ['banner', 'card'] as const) for (const box of boxes) {
      for (const [x, y] of [[0, 0], [picture[0] - 120, 0], [0, picture[1] - 120], [picture[0] - 120, picture[1] - 120], [400, 400]]) {
        const { left, top, drawn } = shown(cropPosition(place, null, faceAt(x, y, 120, picture)), box, picture)
        expect(left).toBeLessThanOrEqual(0)
        expect(top).toBeLessThanOrEqual(0)
        expect(left + drawn[0]).toBeGreaterThanOrEqual(box[0] - 0.1)
        expect(top + drawn[1]).toBeGreaterThanOrEqual(box[1] - 0.1)
        const cx = left + drawn[0] * (x + 60) / picture[0], cy = top + drawn[1] * (y + 60) / picture[1]
        expect(cx > 0 && cx < box[0] && cy > 0 && cy < box[1]).toBe(true)
      }
    }
  })
  test('a large face leaves room for the hair in a card', () => {
    const picture = [1000, 1600], face = faceAt(300, 400, 400, picture), box = [300, 190]
    const { top, drawn } = shown(cropPosition('card', null, face), box, picture)
    const middle = top + drawn[1] * 600 / 1600
    expect(middle).toBeGreaterThan(box[1] / 2)
    expect(middle).toBeLessThan(box[1] * 0.63)
  })
  test('by hand wins over the face; no face and not looked at yet are the same', () => {
    const face = faceAt(500, 300, 150, tall)
    expect(cropPosition('banner', 0, face)).toBe(cropPosition('card', 0, null))
    for (const place of ['banner', 'card'] as const) expect(cropPosition(place, null, [])).toBe(cropPosition(place, null, undefined))
    expect(cropPosition('banner', null, [])).not.toBe(cropPosition('card', null, []))
  })
  test('a position dragged to the exact middle still counts as set', () => {
    for (const v of [0.5, 0.4999, 0.50049]) expect(ownCoverPosition({ 'sys.cover_position': storedPosition(v) })).not.toBeNull()
  })
  test('a gallery takes the face of the picture it shows, and the hand-set position only with the cover', () => {
    const row = { props: { p: ['P'] }, coverFile: 'B', image: 'upload:C', imagePosition: 0.2, faces: { B: faceAt(1, 1, 5, tall), P: faceAt(2, 9, 5, tall) } }
    const at = (cover: string) => galleryCover({ id: 'v', name: '', type: 'gallery', columns: [], cover } as never, row)
    expect(at(COVER_FROM_BODY)).toEqual({ url: '/files/B?w=800', position: cropPosition('card', null, row.faces.B) })
    expect(at(COVER_FROM_PAGE)).toEqual({ url: '/files/C?w=800', position: cropPosition('card', 0.2, null) })
    expect(at('p')).toEqual({ url: '/files/P?w=800', position: cropPosition('card', null, row.faces.P) })
  })
})

test('only boxes inside the picture are faces', () => {
  for (const good of [[], [0, 0, 1, 1], [0.2, 0.1, 0.3, 0.2]]) expect(isFace(good)).toBe(true)
  for (const bad of [null, {}, 'x', [0.1], [0, 0, 0, 0], [-0.1, 0, 0.2, 0.2], [0.9, 0, 0.2, 0.2], [0, 0.9, 0.2, 0.2], [0, 0, NaN, 0.1], [0, 0, '0.1', 0.1], [0, 0, 0.1, 0.1, 0.1]]) expect(isFace(bad)).toBe(false)
})

describe('looking for a face', async () => {
  const cascade = readCascade(await Bun.file('src/client/face/lbpcascade_animeface.bin').arrayBuffer())
  const flat = (w: number, h: number, paint: (x: number, y: number) => number) => {
    const rgba = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.fill(paint(x, y), (y * w + x) * 4, (y * w + x) * 4 + 4)
    return rgba
  }
  test('the largest one, where it is, as shares of the picture', () => {
    // One rule instead of a face: a middle brighter than all eight cells around it.
    const words = new DataView(new ArrayBuffer(4 * 14))
    ;[1, 1].forEach((v, i) => words.setInt32(i * 4, v, true))
    words.setFloat32(8, 0.5, true)
    words.setInt32(12, 8 << 16 | 8 << 24, true)
    words.setInt32(16, 1, true)
    words.setFloat32(48, 1, true)
    const lamp = readCascade(new Uint8Array([...new TextEncoder().encode('notice'), 0, ...new Uint8Array(words.buffer)]).buffer)
    const inside = (x: number, y: number, left: number, top: number, size: number) => x >= left && x < left + size && y >= top && y < top + size
    const [x, y, w, h] = findFace(lamp, flat(400, 600, (x, y) => inside(x, y, 250, 400, 60) || inside(x, y, 60, 60, 20) ? 250 : 10), 400, 600) as number[]
    expect(w * 400).toBeCloseTo(h * 600, 5)
    expect(w * 400).toBeGreaterThan(60)
    expect(Math.abs((x + w / 2) * 400 - 280)).toBeLessThan(15)
    expect(Math.abs((y + h / 2) * 600 - 430)).toBeLessThan(15)
  })
  test('nothing in one colour, a gradient, or a picture smaller than a face', () => {
    expect(findFace(cascade, flat(300, 600, () => 200), 300, 600)).toEqual([])
    expect(findFace(cascade, flat(600, 300, x => x / 3), 600, 300)).toEqual([])
    expect(findFace(cascade, flat(600, 10, x => x % 7 * 30), 600, 10)).toEqual([])
    expect(findFace(cascade, flat(1, 600, (_, y) => y % 255), 1, 600)).toEqual([])
  })
})
