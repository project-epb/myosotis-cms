import { describe, expect, test } from 'bun:test'
import { compileCss } from '../src/shared/css'

const page = (css: string) => compileCss(css, { page: 'P1' })
const out = (css: string) => { const r = page(css); if ('error' in r) throw new Error(r.error); return r.css }

describe('compileCss', () => {
  test('confines a sheet to the bodies that include it', () => {
    expect(out(':root{--a:1}.x{color:red}')).toBe('@layer myo-page{@scope ([data-myo-css~="P1"]){:scope{--a:1}.x{color:red}}}')
  })

  test('stays confined without a layer, for other sites', () => {
    expect(compileCss('.x{color:red}', { page: 'P1', unlayered: true })).toEqual({ css: '@scope ([data-myo-css~="P1"]){.x{color:red}}' })
  })

  test('refuses whatever a browser would read as closing the scope', () => {
    for (const css of [
      '.a{color:red}}body{display:none}',
      // A browser ends a string at the line break; postcss does not.
      '.a{content:"\n}}}body{display:none}/*"}',
      '.a{content:"\\\\\n}}}body{display:none}"}',
      ".a{background:url(x'y)}",
      '.a{background:u\\72l(}}} ")}',
      '.a{color:red',
      '.a{/* open',
      '.a{width:calc(1px}',
    ]) expect(page(css)).toHaveProperty('error')
  })

  test('accepts brackets inside strings, comments, urls and escapes', () => {
    for (const css of ['.a{content:"}"}', '.a{/* } */color:red}', '.a{background:url(a}b.png)}', '.a\\}b{color:red}', '.a{content:"x\\\ny"}', '.a{background:url( "a)b.png" )}'])
      expect(page(css)).toHaveProperty('css')
  })

  test('reports the line of the first problem', () => {
    expect(page('.a{\n  color:red;\n}\n}\n')).toMatchObject({ line: 4 })
  })

  test('drops outside sheets and fixed positioning, however written', () => {
    const css = out('@import "x.css";@IMPORT url("y.css");.a{POSITION:Fixed;color:red}.b{position:var(--p)}.c{p\\6fsition:fixed}.d{position:sticky}')
    expect(css).not.toMatch(/import|fixed|--p/i)
    expect(css).toContain('position:sticky')
  })

  test('keeps keyframes and fonts out of the scope, where they are not allowed', () => {
    expect(out('.a{animation:k 1s}@keyframes k{to{opacity:0}}')).toMatch(/^@layer myo-page\{@keyframes k\{to\{opacity:0\}\}@scope/)
  })

  test('the public site gets the global sheet unconfined', () => {
    expect(compileCss('@import "x";body{position:fixed}', 'document')).toEqual({ css: '@layer myo-workspace{body{position:fixed}}' })
  })
})

test('styles set on pages keep their order by layer, apart from other pages', () => {
  const at = (n: number, document?: boolean) => { const r = compileCss('#a .b{color:red}', { tree: 'P1', n, document }); return 'css' in r ? r.css : '' }
  expect(at(0)).toBe('@layer myo-tree.pP1-0{@scope ([data-myo-tree="P1"] .prose-myo){#a .b{color:red}}}')
  expect(at(1, true)).toBe('@layer myo-tree.pP1-1{#a .b{color:red}}')
})
