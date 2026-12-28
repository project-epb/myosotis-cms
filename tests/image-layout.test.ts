import { describe, expect, test } from 'bun:test'
import { expandTree } from '../src/shared/include'
import { canLead, extractRefs, imageFiles, parseMd, renderHtml, type RenderResolver } from '../src/shared/markdown'
import { blocksText, excerptOf, textBlocks } from '../src/shared/page-text'

const SIZES: Record<string, [number, number]> = { TALL: [900, 1200], WIDE: [1600, 900], SQUARE: [1000, 1000], TINY: [64, 64], STRIP: [4000, 400] }
const resolver: RenderResolver = {
  page: () => null, file: (id, w) => `/f/${id}${w ? `?w=${w}` : ''}`,
  image: id => SIZES[id] ? { width: SIZES[id][0], height: SIZES[id][1], mime: 'image/png' } : null,
}
const html = (md: string) => renderHtml(md, resolver)
const items = (md: string) => [...html(md).matchAll(/class="gallery-item[^"]*" style="([^"]*)"/g)].map(m => Object.fromEntries(m[1].split(';').map(p => [p.slice(2, p.indexOf(':')), Number(p.slice(p.indexOf(':') + 1))])))
const gallery = (ids: string[], attrs = '') => `:::gallery${attrs}\n${ids.map(id => `![](upload:${id})`).join('\n')}\n:::`

describe('size and position after an image', () => {
  test('read from what is written right after it', () => {
    expect(html('![a](upload:WIDE){width=40% align=right} 字')).toMatch(/<img[^>]*class="img-sized img-share img-right" style="--width:40%"[^>]*> 字/)
    expect(html('![a](upload:WIDE){align="left" width=\'300px\'}')).toMatch(/class="img-sized img-left" style="--width:300px"/)
    expect(html('[![a](https://e.x/a.png){width=30%}](https://e.x)')).toMatch(/<a [^>]*><img [^>]*--width:30%[^>]*><\/a>/)
  })
  test('anything else in braces stays as text', () => {
    for (const s of ['{.c}', '{width=40% .c}', '{}', '{width}', '{width=40% height=3}', '{width=40%', ' {width=40%}', '\\{width=40%}']) {
      const out = html(`![a](upload:WIDE)${s}`)
      expect(out).not.toContain('--width')
      expect(out).toContain(s.replace('\\', '').trim() + '</p>')
    }
  })
  test('a wrong value counts as left out', () => {
    expect(html('![](upload:WIDE){width=big align=up}')).not.toMatch(/img-|style|\{/)
  })
  test('style takes nothing an author writes but these properties', () => {
    expect(html('<div style="color:red">a</div><img src="https://e.x" style="--w:1;position:fixed">')).not.toContain('style')
  })
})

describe('gallery', () => {
  test('rows fill the width and keep one height', () => {
    const all = items(gallery(['TALL', 'WIDE', 'TALL', 'TALL', 'WIDE', 'SQUARE', 'TALL', 'WIDE', 'WIDE', 'TALL', 'SQUARE', 'TALL']))
    expect(all).toHaveLength(12)
    const rows: typeof all[] = []
    for (const it of all) { const row = rows.at(-1); if (row && row.reduce((n, x) => n + x.w, 0) + it.w <= 100.01) row.push(it); else rows.push([it]) }
    for (const row of rows) {
      const height = (it: typeof row[0]) => it.w * (720 - it.g * 8) / 100 / it.r
      for (const it of row) expect(height(it)).toBeCloseTo(height(row[0]), 0)
      expect(height(row[0])).toBeGreaterThan(150)
      expect(height(row[0])).toBeLessThan(320)
    }
    for (const row of rows.slice(0, -1)) expect(row.reduce((n, x) => n + x.w, 0)).toBeCloseTo(100, 1)
  })
  test('a last row a little short of full grows to fill it; one far from full keeps its height', () => {
    const three = items(gallery(['TALL', 'TALL', 'TALL']))
    for (const it of three) expect(it).toMatchObject({ w: 33.3333, g: 2 })
    // In a last row below others too, which keep as many as they had.
    expect(items(gallery(Array(7).fill('TALL'))).map(it => it.g)).toEqual([3, 3, 3, 3, 2, 2, 2])
    for (const it of items(gallery(['TALL', 'TALL']))) expect(it.w / 100 * 720 / 0.75).toBeCloseTo(220, 0)
  })
  test('one picture keeps its row height, and never grows past its own', () => {
    expect(items(gallery(['TALL']))[0].w / 100 * 720 / 0.75).toBeCloseTo(220, 0)
    expect(items(gallery(['TINY']))[0]).toMatchObject({ max: 64 })
  })
  test('perrow: so many in every row, filled; a shorter last row keeps the height', () => {
    const height = (it: Record<string, number>) => it.w * (720 - it.g * 8) / 100 / it.r
    const [a, b, c, d, e] = items(gallery(['TALL', 'WIDE', 'WIDE', 'SQUARE', 'TALL'], '{perrow=2 height=100}'))
    for (const [x, y] of [[a, b], [c, d]]) { expect(x.w + y.w).toBeCloseTo(100, 1); expect(height(x)).toBeCloseTo(height(y), 0) }
    expect(height(e)).toBeCloseTo(height(d), 0)
    // Under two upright pictures a wide one would not fit at their height.
    expect(items(gallery(['TALL', 'TALL', 'WIDE'], '{perrow=2}'))[2]).toMatchObject({ w: 100, g: 0 })
    // The only row, two of three: a third each.
    for (const it of items(gallery(['TALL', 'TALL'], '{perrow=3}'))) expect(it).toMatchObject({ w: 33.3333, g: 2 })
  })
  test('perrow=1: as wide as the text, never past its own pixels, on phones too', () => {
    const [a, b] = items(gallery(['TALL', 'TINY'], '{perrow=1}'))
    expect(a).toMatchObject({ w: 100, nw: 100, ng: 0, max: 900 })
    expect(b.max).toBe(64)
  })
  test('narrow rows are pairs', () => {
    const [a, b, c] = items(gallery(['TALL', 'WIDE', 'SQUARE']))
    expect(a.nw + b.nw).toBeCloseTo(100, 1)
    expect(c.nw).toBeLessThan(60)
  })
  test('a waterfall fills the shortest column, whatever the captions', () => {
    const [a, b, c, d] = items(':::gallery{mode=masonry}\n![](upload:TALL)\n![一句话](upload:WIDE)\n![](upload:TALL)\n![](upload:TALL)\n:::')
    expect([a.c, b.c, c.c, d.c]).toEqual([1, 2, 3, 2])
    expect(d).toMatchObject({ o: 56.25, k: 1 })
  })
  test('a strip: one height, all in one row, and its edge cuts a picture', () => {
    const all = ['TALL', 'WIDE', 'SQUARE', 'gone', 'TALL', 'WIDE', 'TALL', 'STRIP', 'SQUARE', 'WIDE', 'TALL', 'TALL']
    for (const n of [5, 7, 12]) for (const from of [0, 1, 2]) {
      const row = items(gallery([...all.slice(from), ...all].slice(0, n), '{mode=strip perrow=2}'))
      for (const [w, g, room, high] of [['w', 'g', 720, 220], ['nw', 'ng', 350, 160]] as const) {
        const px = row.map(it => it[w] * (room - it[g] * 8) / 100)
        for (const [i, it] of row.entries()) { expect(px[i] / it.r).toBeCloseTo(px[0] / row[0].r, 0); expect(Math.abs(px[i] / it.r / high - 1)).toBeLessThan(0.21) }
        let left = 0, i = 0
        while (left + px[i] <= room) left += px[i++] + 8
        expect((room - left) / px[i]).toBeGreaterThan(0.2)
        expect((room - left) / px[i]).toBeLessThan(0.8)
      }
    }
  })
  test('a strip that fits keeps its height, and does not scroll', () => {
    const [a, b] = items(gallery(['TALL', 'TALL'], '{mode=strip}'))
    expect(a.w * (720 - 8) / 100 / 0.75).toBeCloseTo(220, 0)
    expect(a.nw + b.nw).toBeLessThanOrEqual(100)
    expect(items(gallery(['STRIP'], '{mode=strip}'))[0].nw).toBeLessThanOrEqual(100)
    expect(items(gallery(['TINY'], '{mode=strip}'))[0]).toMatchObject({ max: 64 })
  })
  test('unknown sizes and extreme shapes are shown whole in a box of bounded shape', () => {
    const out = html(':::gallery\n![](https://e.x/a.png)\n![](upload:STRIP)\n![](upload:TALL)\n:::')
    expect(out.match(/gallery-item gallery-loose/g)).toHaveLength(2)
    expect(items(':::gallery\n![](https://e.x/a.png)\n:::')[0].r).toBe(1)
  })
  test('autoplay: seconds, 4 without a number, off for anything else', () => {
    const auto = (a: string) => /--auto:(\d+)/.exec(html(gallery(['WIDE', 'TALL'], `{mode=slideshow ${a}}`)))?.[1] ?? null
    expect(['autoplay', 'autoplay=true', 'autoplay=7', 'autoplay=900', '', 'autoplay=false', 'autoplay=0', 'autoplay=-3', 'autoplay=soon'].map(auto)).toEqual(['4', '4', '7', '60', null, null, null, null, null])
  })
  test('wrong attributes fall back', () => {
    expect(html(gallery(['TALL'], '{mode=grid height=x perrow=-1}'))).toBe(html(gallery(['TALL'])))
    expect(html(gallery(['TALL'], '{heights=300}'))).toBe(html(gallery(['TALL'], '{height=300}')))
  })
  test('what is not a picture stays, below; sizes inside are ignored; file names are no captions', () => {
    const out = html(':::gallery\n前 [![甲](upload:TALL)](https://e.x)\n![b.PNG](upload:WIDE){width=20%} 后\n\n- 列\n:::')
    expect(out).toMatch(/gallery-items.*<\/div><p>前[\s\S]*后<\/p><ul>/)
    expect(out.match(/gallery-caption/g)).toHaveLength(1)
    expect(out).not.toMatch(/--width|width=20/)
  })
  test('pictures keep the full image, count for references, and may stand for the page in the order written', () => {
    const md = gallery(['TALL', 'WIDE'])
    expect(html(md).match(/data-full=/g)).toHaveLength(2)
    expect(extractRefs(md).files).toEqual(['TALL', 'WIDE'])
    const lead = (md: string) => imageFiles(parseMd(md)).find(id => canLead(...SIZES[id]))
    expect(lead(gallery(['TINY', 'STRIP', 'TALL', 'WIDE']) + '\n\n![](upload:SQUARE)')).toBe('TALL')
    expect(lead('![](upload:SQUARE)\n\n' + md)).toBe('SQUARE')
    // A comic is long and has faces; a long screenshot has none.
    expect(canLead(...SIZES.STRIP, [0.3, 0.1, 0.4, 0.1])).toBe(true)
    expect(canLead(...SIZES.STRIP, [])).toBe(false)
    expect(canLead(...SIZES.TINY, [0.3, 0.3, 0.4, 0.4])).toBe(false)
  })
})

test('plain text has captions, never attributes', () => {
  const blocks = textBlocks(parseMd('![甲](upload:A){width=40% align=right} 正文\n\n::clear{side=left}\n\n:::gallery{mode=packed caption="设定图"}\n![正面](upload:A){width=3}\n:::'))
  expect(blocksText(blocks)).toBe('[图片：甲] 正文\n设定图\n[图片：正面]')
  expect(excerptOf(blocks)).toBe('[图片：甲] 正文')
})

test('a picture beside the text of an embedded page ends with that page', async () => {
  const expand = async (body: string) => renderHtml(await expandTree(parseMd('::include{#T}\n\n后'), { root: 'R', load: async () => ({ model: 'markdown', body }) }), resolver)
  expect(await expand('![](upload:TALL){align=right}\n\n字')).toMatch(/字<\/p>\s*<div class="img-clear"><\/div>\s*<p>后/)
  expect(await expand('![](upload:TALL){width=30%}\n\n字')).not.toContain('img-clear')
})
