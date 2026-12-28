import { expect, test } from 'bun:test'
import { asGallery, galleries, galleryRange, imageAt, placeFiles, rewriteGalleryHead, rewriteImage, unwrapGallery } from '../src/shared/gallery-edit'
import { gallerySettings, type GallerySettings } from '../src/shared/gallery'
import { applyChanges, editorContainers } from '../src/shared/include-form'
import { parseMd, type Node } from '../src/shared/markdown'

const A = '![](upload:A)', B = '![](upload:B)', C = '![](upload:C)'
const files = (...md: string[]) => md.map(m => ({ md: m, image: m.startsWith('!') }))
/** Drops files where `|` stands (or between two), and marks where the cursor ends up. */
function drop(text: string, ...md: string[]) {
  const from = text.indexOf('|'), to = text.lastIndexOf('|') === from ? from : text.lastIndexOf('|') - 1, doc = text.replaceAll('|', '')
  const r = placeFiles(doc, { from, to }, files(...md))
  if (!r) return null
  const out = applyChanges(doc, r.changes)
  return `${out.slice(0, r.cursor)}|${out.slice(r.cursor)}`
}
const count = (md: string, name: string) => { let n = 0; const visit = (x: Node) => { if (x.name === name) n++; x.children?.forEach(visit) }; visit(parseMd(md)); return n }

test('several images make a gallery on lines of its own; one does not', () => {
  expect(drop('前|', A, B)).toBe(`前\n\n:::gallery\n${A}\n${B}\n:::|\n`)
  expect(drop('前|后', A, B)).toBe(`前\n\n:::gallery\n${A}\n${B}\n:::|\n\n后`)
  expect(drop('|', A, '[f](upload:F)', B)).toBe(`:::gallery\n${A}\n${B}\n:::\n\n[f](upload:F)|\n`)
  expect(drop('前|', A)).toBeNull()
  expect(drop('前|', '[f](upload:F)', '[g](upload:G)')).toBeNull()
})
test('inside a gallery images become lines of it, wherever the cursor is', () => {
  for (const [from, to] of [
    [`:::gallery\n${A}|\n:::`, `:::gallery\n${A}\n${C}|\n:::`],
    [`:::gallery\n![|](upload:A)\n:::`, `:::gallery\n${A}\n${C}|\n:::`],
    [`:::gallery\n|${A}\n:::`, `:::gallery\n${C}|\n${A}\n:::`],
    [`:::gallery\n${A}\n|:::`, `:::gallery\n${A}\n${C}|\n:::`],
    [`:::gal|lery{mode=waterfall}\n${A}\n:::`, `:::gallery{mode=waterfall}\n${C}|\n${A}\n:::`],
    [`:::gallery\n|\n:::`, `:::gallery\n${C}|\n:::`],
    [`:::gallery\n|${A}|\n${B}\n:::`, `:::gallery\n${C}|\n${B}\n:::`],
    [`> :::gallery\n> ${A}|\n> :::`, `> :::gallery\n> ${A}\n> ${C}|\n> :::`],
  ]) expect(drop(from, C)).toBe(to)
  expect(drop(`:::gallery\n${A}\n:::|`, C)).toBeNull()
})
test('a new gallery does not end the containers around it', () => {
  const out = drop('::::columns\n:::column\n|\n:::\n:::column\n右\n:::\n::::', A, B)!.replace('|', '')
  expect(count(out, 'column')).toBe(2)
  expect(galleries(out)).toHaveLength(1)
  let inside = false
  const visit = (n: Node, col: boolean) => { if (n.name === 'gallery') inside = col; n.children?.forEach(c => visit(c, col || n.name === 'column')) }
  visit(parseMd(out), false)
  expect(inside).toBe(true)
})

test('an opening line gives up only what changes', () => {
  const to = (head: string, patch: Partial<GallerySettings>) => {
    const [g] = galleries(`${head}\n${A}\n:::`)
    return rewriteGalleryHead(head, { ...g.settings, ...patch })
  }
  expect(to(':::gallery', { mode: 'waterfall', perrow: 4 })).toBe(':::gallery{mode=waterfall perrow=4}')
  expect(to(':::gallery{mode=waterfall perrow=4}', { mode: 'packed', perrow: null })).toBe(':::gallery')
  expect(to(':::gallery{#x .wide data-a="1 2" heights=300 mode=masonry}', { height: 260 })).toBe(':::gallery{#x .wide data-a="1 2" height=260 mode=masonry}')
  expect(to(':::gallery{mode=nonsense foo}', { caption: '设 "定" }图' })).toBe(`:::gallery{mode=nonsense foo caption='设 "定" &#125;图'}`)
  expect(galleries(`:::gallery{caption='设 "定" &#125;图'}\n${A}\n:::`)[0].settings.caption).toBe('设 "定" }图')
  expect(to(':::gallery{mode=slideshow}', { autoplay: 4 })).toBe(':::gallery{mode=slideshow autoplay}')
  expect(to(':::gallery{autoplay=true mode=slideshow}', {})).toBe(':::gallery{autoplay=true mode=slideshow}')
  expect(to(':::gallery{autoplay mode=slideshow}', { autoplay: null })).toBe(':::gallery{mode=slideshow}')
  expect(to(':::gallery{caption="a" mode=slideshow}', {})).toBe(':::gallery{caption="a" mode=slideshow}')
})
test('only a whole gallery is one: half-written ones and code stay text', () => {
  for (const doc of [':::gallery', `:::gallery\n${A}`, `:::gallery{mode=\n${A}\n:::`, `\`\`\`\n:::gallery\n:::\n\`\`\``, `::gallery\n${A}\n:::`]) expect(galleries(doc)).toEqual([])
  expect(editorContainers(`:::gallery 字\n${A}\n:::`).flatMap(c => asGallery('', c) ?? [])).toEqual([])
  expect(galleries(`::::callout\n:::gallery\n${A}\n:::\n::::`)).toHaveLength(1)
})
test('taken apart, pictures stay apart from the text around; removed, they go', () => {
  const doc = `前\n:::gallery{mode=slideshow}\n${A}\n${B}\n:::\n后`, [g] = galleries(doc)
  expect(applyChanges(doc, unwrapGallery(doc, g)!.changes)).toBe(`前\n\n${A}\n${B}\n\n后`)
  const spaced = `前\n\n:::gallery\n${A}\n:::\n\n后`, r = galleryRange(spaced, galleries(spaced)[0])
  expect(spaced.slice(0, r.from) + spaced.slice(r.to)).toBe('前\n\n后')
})

test('an image takes its settings and keeps the rest', () => {
  const to = (doc: string, patch: object, from = doc.indexOf('![')) => { const img = imageAt(doc, from)!; return rewriteImage(doc.slice(img.range.from, img.range.to), img, { ...img, ...patch }) }
  expect(to('![a](upload:A)', { width: '50%', align: 'right' })).toBe('![a](upload:A){width=50% align=right}')
  expect(to('![a](upload:A "题"){align=right  width="300px"}', { alt: 'b' })).toBe('![b](upload:A "题"){align=right  width="300px"}')
  expect(to('![a](upload:A){width=50% align=right}', { width: null, align: 'center' })).toBe('![a](upload:A)')
  expect(to('![a](upload:A){.c}', { width: '25%' })).toBe('![a](upload:A){width=25%}')
  const twice = `${A} 字 ${A}{width=30%}`
  expect(imageAt(twice, twice.lastIndexOf('!['))!.width).toBe('30%')
  expect(imageAt('`![](upload:A)`', 1)).toBeNull()
})
test('a description reads back as it was typed', () => {
  for (const alt of ['正面', '[1] 图', 'a:b *c* _d_', '10:30', 'x\\y', '<b>&amp;', '~~a~~ `b`']) {
    const out = rewriteImage('![x](upload:A)', imageAt('![x](upload:A)', 0)!, { alt, width: null, align: 'center' })
    expect(imageAt(out, 0)?.alt).toBe(alt)
  }
})
test('settings read as the renderer reads them', () => {
  expect(gallerySettings({ mode: 'Masonry', heights: '9999px', perrow: '0' })).toEqual({ mode: 'waterfall', height: 800, perrow: null, autoplay: null, caption: '' })
})
