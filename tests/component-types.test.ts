import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { TypeEnvironment } from '../src/component-types/environment'
import { markdownDeclaration } from '../src/component-types/markdown'
import { pageImports, type PageAnswer } from '../src/component-types/pages'
import { unescapeText } from '../src/component-types/text'
import { COMPONENT_TEMPLATE } from '../src/shared/component-template'

const modules = new URL('../node_modules/', import.meta.url).pathname
const libraries = new Map<string, string>()
for (const f of readdirSync(modules + 'typescript-6/lib')) if (/^lib\.(es|dom|decorators).*\.d\.ts$/.test(f)) libraries.set('/lib/' + f, readFileSync(`${modules}typescript-6/lib/${f}`, 'utf8'))
for (const f of ['@types/react/index.d.ts', '@types/react/global.d.ts', '@types/react/jsx-runtime.d.ts', '@types/react-dom/index.d.ts', '@types/react-dom/client.d.ts', 'csstype/index.d.ts']) libraries.set('/node_modules/' + f, readFileSync(modules + f, 'utf8'))

const id = (c: string) => c.repeat(26)
const SELF = id('0'), A = id('A'), B = id('B'), GONE = id('G')
const tsx = (source: string): PageAnswer => ({ source, declaration: false })

/** An environment over `pages`, once everything `source` leads to is read. */
async function open(source: string, pages: Record<string, PageAnswer> = {}) {
  const reads: string[] = []
  const env = new TypeEnvironment({ libraries, pageId: SELF, read: async page => { reads.push(page); return pages[page] ?? null } })
  const settle = () => new Promise(r => setTimeout(r, 5))
  env.update(source)
  await settle()
  const marked = () => env.problems().map(p => source.slice(p.from, p.to))
  return { env, reads, settle, marked, at: (text: string, offset = 0) => source.indexOf(text) + offset }
}

test('a Markdown page declares its params, whatever is written in them', async () => {
  const html = '<h2><span data-myo-param="标题" data-default="a &#x22;b&#x22; */ c"></span></h2><i title="<span data-myo-param=\'fake\'>">x</i>'
    + '<p><span data-myo-param="标题"></span><span data-myo-param="two words"></span><span data-myo-param="children"></span></p>'
  const page = { source: markdownDeclaration('模板 */', html), declaration: true }
  const { env, marked, at } = await open(`import T from 'myo:page/${A}'\nexport default () => <><T 标题={1}><b /></T><T fake="x" /></>`, { [A]: page })
  expect(marked()).toEqual(['fake'])
  expect(env.hover(at('标题'))!.tags).toEqual([{ name: 'default', text: 'a "b" *\u200b/ c' }])
  expect(page.source).toContain('"two words"?: string | number | boolean')
})

test('imports are found in the parsed source, not in text that looks like one', () => {
  const source = `import A from 'myo:page/${A}'
// import C from 'myo:page/${GONE}'
const text = "import D from 'myo:page/${GONE}'"
const Lazy = lazy(() => import('myo:page/${B}'))
export default () => <p>import E from 'myo:page/${GONE}' {'myo:page/${GONE}'}</p>`
  expect(pageImports(source).map(i => [i.id, source.slice(i.from, i.to)])).toEqual([[A, `'myo:page/${A}'`], [B, `'myo:page/${B}'`]])
})

test('pages importing each other and the component itself are each read once, and typed', async () => {
  const { reads, marked } = await open(`import A from 'myo:page/${A}'\nexport interface Props { own?: 1 | 2 }\nexport default (p: Props) => <><A b="x" own={1} /><A b="y" own={3} /></>`, {
    [A]: tsx(`import B, { type Props as Of } from 'myo:page/${B}'\nimport Me, { type Props as Own } from 'myo:page/${SELF}'\nexport interface Props { b?: Of['b'], own?: Own['own'] }\nexport default (p: Props) => <B><Me /></B>`),
    [B]: tsx(`import A from 'myo:page/${A}'\nexport interface Props { b?: 'x', children?: React.ReactNode }\nexport default (p: Props) => <A />`),
  })
  expect(reads).toEqual([A, B])
  expect(marked()).toEqual(['b', 'own'])
})

test('a page that cannot be read marks its import only; one with no answer marks nothing', async () => {
  const source = `import Gone, { type Props } from 'myo:page/${GONE}'\nimport Slow from 'myo:page/${A}'\nexport default (p: Props) => <><Gone x={1} /><Slow y="2" /></>`
  expect((await open(source, { [GONE]: { problem: '无权查看' } })).marked()).toEqual([`'myo:page/${GONE}'`])
})

test('a changed page is read again and checked against; with no answer, what was known stands', async () => {
  const pages: Record<string, PageAnswer> = { [A]: tsx('export default (p: { old?: string }) => null') }
  const { env, settle, marked, reads } = await open(`import A from 'myo:page/${A}'\nexport default () => <A old="1" />`, pages)
  expect(marked()).toEqual([])
  pages[A] = tsx('export default (p: { renamed?: string }) => null')
  env.refresh([B])
  await settle()
  expect(reads).toEqual([A])
  env.refresh([A])
  await settle()
  expect(marked()).toEqual(['old'])
  delete pages[A]
  env.refresh(null)
  await settle()
  expect(marked()).toEqual(['old'])
})

test('a slower, older answer does not replace a newer one', async () => {
  const answers: ((a: PageAnswer) => void)[] = []
  const env = new TypeEnvironment({ libraries, pageId: SELF, read: () => new Promise(r => answers.push(r)) })
  env.update(`import A from 'myo:page/${A}'\nexport default () => <A x="1" />`)
  env.refresh([A])
  answers[1](tsx('export default (p: { x?: string }) => null'))
  await Promise.resolve()
  answers[0](tsx('export default () => null'))
  await new Promise(r => setTimeout(r, 5))
  expect(env.problems()).toEqual([])
})

test('literals beyond ASCII are printed as written', () => {
  expect(unescapeText('"\\u7070" | "\\uD83D\\uDE00"')).toBe('"灰" | "😀"')
  // A backslash in the text, and a control character, which would not show.
  expect(unescapeText('"C:\\\\u7070" | "\\u0007"')).toBe('"C:\\\\u7070" | "\\u0007"')
})

test('definitions lead to the source or a page, not to libraries nor to themselves', async () => {
  const { env, at } = await open(`import Card from 'myo:page/${A}'
import { useState } from 'react'
import { useViewingPage } from 'myo:context'
const local = 1
export default () => { useState(local); useViewingPage().title; return <Card title="x" /> }`, { [A]: tsx('export default (p: { title?: string }) => null') })
  const target = (text: string, offset = 1) => env.definition(at(text, offset))?.target
  expect(target('(local', 2)).toEqual({ page: null, from: at('local'), to: at('local') + 5 })
  expect(target('title="x"')?.page).toBe(A)
  expect(target('<Card', 2)?.page).toBe(A)
  expect(target('local =')).toBeUndefined()
  expect(target('useState(')).toBeUndefined()
  expect(target('title;')).toBeUndefined()
})

test('what runs all right is not marked', async () => {
  const { marked } = await open(`import { useRef } from 'react'
import Chart, { type Options } from 'https://esm.sh/chart.js@4'
import * as d3 from 'https://esm.sh/d3@7'
import { usePage, useViewingPage } from 'myo:context'
interface Props { children?: React.ReactNode }
const add = (a, b) => a + b
export default function X({ children }: Props) {
  const chart = useRef<Chart | null>(null), all = [], byName = {}
  let s: d3.Selection<any>, o: Options
  const { 好友 = [], 宿敌 } = useViewingPage().properties
  all.push(add(1, 2), ...usePage(好友.map(p => p.id)).map(p => p.title), usePage(宿敌?.[0]?.id).title, usePage(null).title, usePage(['x', null])[1].title)
  byName['x'] = 1
  return <div style={{ '--size': 3, width: d3.max(all) }}>{children}</div>
}`)
  expect(marked()).toEqual([])
  expect((await open(COMPONENT_TEMPLATE)).marked()).toEqual([])
  expect((await open(`import { usePage } from 'myo:context'\nusePage('x').map; usePage(['x']).title; usePage(1)`)).marked()).toEqual(['map', 'title', '1'])
  // React is not in scope by itself at run time, only its types are.
  expect((await open('export default () => { React.useState(0); return <b clasName="x" /> }')).marked()).toEqual(['React', 'clasName'])
})

test('after a space or a quote, completion comes up in a tag and not where anything goes', async () => {
  const tag = await open(`function Card(p: { tone?: '灰' | '蓝' }) { return null }\nexport default () => <Card />`)
  expect(tag.env.complete(tag.at('/>'), false)!.candidates.map(c => c.name)).toContain('tone')
  const statement = await open('const a = 1\nconst b = ')
  expect(statement.env.complete(statement.at('b = ', 4), false)).toBeNull()
  expect(statement.env.complete(statement.at('b = ', 4), true)!.candidates.map(c => c.name)).toContain('a')
  const call = await open('parseInt("1", )')
  expect(call.env.complete(call.at(', ', 2), false)).toBeNull()
  expect(call.env.complete(call.at('",', 1), false)).toBeNull()
  const element = await open('const Card = () => null\nexport default () => <')
  expect(element.env.complete(element.at('=> <', 4), false)!.candidates.map(c => c.name)).toContain('Card')
})

test('completing a member that needs another way of writing replaces the dot too', async () => {
  const { env, at } = await open(`const x: { 'two words': 1 } = null!, y: { z: 1 } | undefined = Math.random() ? { z: 1 } : undefined\nx.;\ny.;`)
  expect(env.complete(at('x.;', 2), false)!.candidates.find(c => c.name === 'two words')).toMatchObject({ insert: '["two words"]', before: 1 })
  expect(env.complete(at('y.;', 2), false)!.candidates.find(c => c.name === 'z')).toMatchObject({ insert: '?.z', before: 1 })
})
