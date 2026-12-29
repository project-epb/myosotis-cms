import { describe, expect, test } from 'bun:test'
import { canvasRefs, canvasTarget, parseCanvas } from '../src/shared/canvas'
import { compileCss } from '../src/shared/css'
import { dropExt, fileExt, fileIdInUrl, fileIdOf, fileIdsIn, fileRef } from '../src/shared/file-ref'
import { FILE_IMAGE_RE, imageAt } from '../src/shared/gallery-edit'
import { extractRefs, imageFiles, parseMd, renderHtml } from '../src/shared/markdown'
import { COVER_FROM_PAGE, fileUrl, isImageRef, refUrl } from '../src/shared/model'
import { sizedIds } from '../src/shared/refs'
import { galleryCover } from '../src/shared/view'

const A = '01M8GP3KM44RZBFVT3ZH70H8RS', B = '01M8GP3KM44RZBFVT3ZH70H8RT', C = '0ZNYND8BC5G4280C6D74ME6J88'

describe('reading a reference', () => {
  test('the extension is no part of the id, right or wrong', () => {
    for (const ext of ['', '.png', '.nonsense', '.tar.gz', '.', '.图片']) expect(fileIdOf(`upload:${A}${ext}`)).toBe(A)
    expect(fileIdOf('upload:fk_a1.png')).toBe('fk_a1')
    for (const other of ['https://e.x/a.png', `page:${A}`, '🐱']) expect(fileIdOf(other)).toBeNull()
  })
  test('a file: address is a file on the reader\'s machine, not one stored here', () => {
    for (const v of [`file:///Users/me/${A}.png`, `file://host/${A}`]) {
      expect(fileIdOf(v)).toBeNull()
      expect(isImageRef(v)).toBe(false)
      expect(fileIdsIn(`![](${v})`)).toEqual([])
      expect(renderHtml(`![a](${v}) [b](${v})`, { page: () => null, file: id => `<${id}>` })).not.toContain(A)
    }
  })
  test('what follows the extension stays', () => {
    expect(dropExt(`${A}.mp4#t=1.5`)).toBe(`${A}#t=1.5`)
    expect(dropExt(`${A}#t=1.5`)).toBe(`${A}#t=1.5`)
  })
  test('the id is there without it, and the address with it', () => {
    for (const ref of [`upload:${A}#xywh=percent:1,2,3,4`, `upload:${A}.png#xywh=percent:1.5,2,3,4`, `upload:${A}.mp4#t=1.5`]) expect(fileIdOf(ref)).toBe(A)
    expect(refUrl(`upload:${A}.png#xywh=percent:1.5,2,3,4`, id => fileUrl(id, 320))).toBe(`/files/${A}?w=320#xywh=percent:1.5,2,3,4`)
    const out = renderHtml(`::video{src="upload:${A}.mp4#t=1.5"}\n\n[f](upload:${B}.pdf#page=3)`, { page: () => null, file: fileUrl, poster: () => '/poster' })
    expect(out).toContain(`src="/files/${A}#t=1.5"`)
    // Going to that moment would take the cover away.
    expect(out).not.toContain('poster')
    expect(out).toContain(`href="/files/${B}#page=3"`)
  })
  test('the id in an address', () => {
    for (const url of [`/files/${A}#xywh=percent:1,2,3,4`, `/files/${A}`, `/files/${A}.webp`, `https://cms.x/files/${A}.png`]) expect(fileIdInUrl(url)).toBe(A)
    for (const url of ['https://e.x/files/PHOTO.JPG', `/files/${A}?w=320`, `https://e.x/a/files/${A}`]) expect(fileIdInUrl(url)).toBeNull()
  })
})

describe('writing a reference', () => {
  test('the type decides, then the name, else nothing', () => {
    expect(fileRef({ id: A, mime: 'image/jpeg', name: 'a.PNG' })).toBe(`upload:${A}.jpg`)
    expect(fileRef({ id: A, mime: 'font/woff2' })).toBe(`upload:${A}.woff2`)
    expect(fileExt({ mime: 'text/plain; charset=utf-8' })).toBe('txt')
    expect(fileExt({ mime: 'application/octet-stream', name: 'Font.WOFF2' })).toBe('woff2')
    for (const name of [undefined, 'README', '报告 v1.2', 'a.b"c', '.']) expect(fileRef({ id: A, mime: 'application/octet-stream', name })).toBe(`upload:${A}`)
  })
  test('addresses have one spelling, whatever the reference says', () => {
    expect(refUrl(`upload:${A}.png`, id => fileUrl(id, 800))).toBe(`/files/${A}?w=800`)
  })
})

describe('both spellings are one file', () => {
  const md = `![](upload:${A}) ![](upload:${A}.png) [f](upload:${B}.zip)\n\n::video{src="upload:${C}.mp4"}\n`
  test('in a body', () => {
    expect(extractRefs(md).files).toEqual([A, B, C])
    expect(imageFiles(parseMd(md))).toEqual([A])
    expect(sizedIds(md)).toEqual([A, C])
  })
  test('when it is shown', () => {
    const out = renderHtml(`${md}\n:::callout{icon="upload:${A}.svg"}\nx\n:::\n\n:emoji[a]{src="upload:${B}.gif"}`, { page: () => null, file: (id, w) => `<${id}|${w ?? ''}>` })
    expect(out).not.toMatch(/\.(png|zip|mp4|svg|gif)/)
  })
  test('in the editor', () => {
    const source = `![甲](upload:${A}.png){width=50%}`
    expect(imageAt(source, 0)?.id).toBe(A)
    expect([...source.matchAll(FILE_IMAGE_RE)].map(m => m[2])).toEqual([A])
  })
  test('on a canvas', () => {
    const at = { x: 0, y: 0, width: 1, height: 1 }
    const c = parseCanvas([{ id: '1', type: 'file', file: `upload:${C}.png`, ...at }, { id: '2', type: 'text', text: `![](upload:${A}) ![](upload:${B}.jpg)`, ...at }].map(n => JSON.stringify(n)).join('\n'))
    expect(canvasRefs(c).files).toEqual([C, A, B])
    expect(canvasTarget(`page:${A}.png`)).toBeNull()
  })
  test('as a cover', () => {
    const face = [0.1, 0.1, 0.2, 0.2] as [number, number, number, number]
    const view = { cover: COVER_FROM_PAGE } as never
    const at = (image: string) => galleryCover(view, { props: {}, image, faces: { [A]: face } })
    expect(at(`upload:${A}.png`)).toEqual(at(`upload:${A}`))
  })
})

test('a file counts as used however its content names it', () => {
  const css = `/* upload:${C} */ @font-face{src:url(upload:${A}.woff2)} .a{background:url("/files/${B}.png")}`
  const tsx = `export default () => <img src="/files/${A}?w=320" alt={'https://cms.x/files/${B}'} />`
  expect(fileIdsIn(css)).toEqual([C, A, B])
  expect(fileIdsIn(tsx)).toEqual([A, B])
  expect(fileIdsIn(`{"file":"upload:${A}.png"} ![](upload:${A})`)).toEqual([A])
})

describe('files in a style page', () => {
  const css = (source: string, origin?: string) => { const r = compileCss(source, 'document', origin); return 'css' in r ? r.css : r.error }
  test('get an address, wherever the sheet goes', () => {
    const font = `@font-face{font-family:F;src:url(upload:${A}.woff2) format("woff2"),url( 'upload:${B}#x' )}`
    expect(css(font)).toContain(`src:url("/files/${A}") format("woff2"),url("/files/${B}#x")`)
    expect(css(font, 'https://cms.x')).toContain(`url("https://cms.x/files/${A}")`)
    const scoped = compileCss(`${font}.a{--b:URL("upload:${A}")}`, { page: 'P1' })
    expect('css' in scoped && scoped.css).toContain(`{--b:url("/files/${A}")}`)
    expect('css' in scoped && scoped.css).not.toContain('upload:')
  })
  test('text and other addresses stay as written', () => {
    for (const value of [`content:"url(upload:${A})"`, 'background:url(/files/x.png)', 'background:url(file:///etc/passwd)', `background:url("a.png?u=upload:${A}")`])
      expect(css(`.a{${value}}`)).toContain(value)
  })
})
