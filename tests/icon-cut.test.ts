import { expect, test } from 'bun:test'
import { cutOf, cutThumb, withCut } from '../src/shared/icon-cut'
import { renderHtml, mentionIconOf } from '../src/shared/markdown'
import { fileUrl } from '../src/shared/model'

const ID = '01M8GP3KM44RZBFVT3ZH70H8RS', REF = `upload:${ID}.png`
const at = (xywh: string) => cutOf(`${REF}#xywh=${xywh}`)
const middle = { x: 0, y: 0, w: 100, h: 100 }

test('a part is written after the reference and read back, from an address too', () => {
  const ref = withCut(REF, { x: 12.3456, y: 0, w: 33.333333, h: 5 })
  expect(ref).toBe(`${REF}#xywh=percent:12.35,0,33.33,5`)
  expect(cutOf(ref)).toEqual({ x: 12.35, y: 0, w: 33.33, h: 5 })
  expect(cutOf(`/files/${ID}?w=320#xywh=percent:1,2,3,4`)).toEqual({ x: 1, y: 2, w: 3, h: 4 })
  // Cutting again replaces the part.
  expect(withCut(ref, { x: 0, y: 0, w: 50, h: 50 })).toBe(`${REF}#xywh=percent:0,0,50,50`)
})

test('without a part the picture is shown whole', () => {
  for (const v of [REF, `https://e.x/i.svg#home`, `${REF}#t=1`, '🐱']) expect(cutOf(v)).toBeNull()
})

test('a part that makes no sense stands for the middle of the picture', () => {
  for (const v of ['', 'percent:', 'percent:1,2,3', 'percent:a,b,c,d', 'percent:0,0,0,50', 'percent:0,0,50,0', 'percent:60,0,50,50', 'percent:0,90,50,50', 'percent:-5,0,50,50', 'percent:0,0,1e1,5', '0,0,100,100', 'percent:1,2,3,4,5'])
    expect(at(v)).toEqual(middle)
  // Rounded up, both ends may add up to a little over the picture.
  expect(at('percent:66.67,0,33.34,20')).toEqual({ x: 66.67, y: 0, w: 33.34, h: 20 })
})

test('a small icon never loads a large picture, a small part never a blurred one', () => {
  expect(cutThumb(15, null)).toBe(320)
  expect(cutThumb(15, { ...middle, w: 12.5 })).toBe(320)
  expect(cutThumb(56, { ...middle, w: 35 })).toBe(320)
  expect(cutThumb(56, { ...middle, w: 34 })).toBe(800)
  expect(cutThumb(56, { ...middle, w: 13 })).toBe(1600)
})

test('the icon of a mentioned page is cut in the rendered body', () => {
  const html = (icon: string) => renderHtml(`:page{#${ID}}`, { file: () => '', page: () => ({ title: 'T', href: '/p/x', icon: mentionIconOf({ icon, kind: 'page', bodyLen: 1 }, fileUrl) }) })
  const cut = html(withCut(REF, { x: 10, y: 20, w: 30, h: 40 }))
  expect(cut).toContain('style="--x:10;--y:20;--w:30;--h:40"')
  expect(cut).toContain(`src="/files/${ID}?w=320#xywh=`)
  expect(html(REF)).toContain(`<img class="mention-icon" src="/files/${ID}?w=320"`)
})
