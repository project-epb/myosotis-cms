import { describe, expect, test } from 'bun:test'
import { canvasHtml, type CanvasParts } from '../src/server/core/canvas'
import { canvasLook, parseCanvas } from '../src/shared/canvas'

const none: CanvasParts = { note: () => '', page: () => null, view: () => null, file: () => null }
const draw = (items: object[], parts: Partial<CanvasParts> = {}) => canvasHtml(parseCanvas(items.map(i => JSON.stringify(i)).join('\n')), canvasLook(undefined), { ...none, ...parts })
const at = (id: string, x: number, y: number, more: object = {}) => ({ id, type: 'text', text: '', x, y, width: 100, height: 60, ...more })
const id = '01M8GP3KM44RZBFVT3ZH70H8RS'

describe('a canvas drawn for visitors', () => {
  test('nothing from the body gets out of its attribute or tag', () => {
    const bad = '"><script>x</script>'
    const html = draw([
      at('a', 0, 0, { color: `#fff;background:url(//x)${bad}` }), { id: 'g', type: 'group', label: bad, x: 0, y: 0, width: 9, height: 9, color: 'red' },
      { id: 'l', type: 'link', url: `javascript:alert(1)${bad}`, x: 0, y: 0, width: 9, height: 9 },
      { id: 'f', type: 'file', file: `../${bad}`, x: 0, y: 0, width: 9, height: 9 },
      { id: 'e', fromNode: 'a', toNode: 'g', label: bad, color: '#12345' },
    ])
    expect(html).not.toContain('<script')
    expect(html).not.toContain('--c:')
    expect(html).not.toContain('href=')
  })
  test('presets and hex colours are used', () => {
    expect(draw([at('a', 0, 0, { color: '1' })])).toContain('--c:var(--canvas-1)')
    expect(draw([at('a', 0, 0, { color: '#0Af' })])).toContain('--c:#0Af')
  })
  test('a page that may not be shown says so, whatever the reason', () => {
    const card = { id: 'p', type: 'file', file: `page:${id}`, x: 0, y: 0, width: 200, height: 80 }
    expect(draw([card])).toContain('不存在或无权查看')
    expect(draw([card])).not.toContain(id)
    expect(draw([card], { page: () => ({ title: '甲<', icon: '', image: null, imagePosition: null, text: '' }) })).toContain(`<a href="myo:page/${id}" class="canvas-title">甲&lt;</a>`)
  })
  test('lines to missing nodes are left out', () => {
    const html = draw([at('a', 0, 0), at('b', 300, 0), { id: 'e1', fromNode: 'a', toNode: 'b', label: '兄妹' }, { id: 'e2', fromNode: 'a', toNode: 'zz', label: '没有' }])
    expect(html.match(/canvas-thread/g)).toHaveLength(1)
    expect(html).not.toContain('没有')
  })
  test('any coordinates give a board of finite size holding every card', () => {
    for (const items of [[at('a', -500, -900), at('b', 40, 20)], [at('a', -1e308, 0), at('b', 1e308, 1e308, { width: 1e300 })]]) {
      const html = draw([...items, { id: 'e', fromNode: 'a', toNode: 'b' }])
      expect(html).not.toMatch(/NaN|Infinity|e\+/)
      const [, w, h] = /canvas-board" style="width:(\d+)px;height:(\d+)px/.exec(html)!
      for (const m of html.matchAll(/left:(-?\d+)px;top:(-?\d+)px;width:(\d+)px;height:(\d+)px/g)) {
        const [x, y, cw, ch] = m.slice(1).map(Number)
        expect(x >= 0 && y >= 0 && x + cw <= Number(w) && y + ch <= Number(h)).toBe(true)
      }
    }
  })
})
