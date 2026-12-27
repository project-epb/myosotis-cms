import { expect, test } from 'bun:test'
import { composes, expandTree, formatInclude, INCLUDE_HEAD_RE, MAX_DEPTH, parseInclude, type ContentModel } from '../src/shared/include'
import { MAX_PAGES } from '../src/shared/model'
import { parseMd, renderHtml } from '../src/shared/markdown'

const resolver = { page: () => null, file: (id: string) => id }

type Page = { model: ContentModel, body: string }

async function render(md: string, pages: Record<string, Page>, placeholders = false) {
  const tree = await expandTree(parseMd(md), {
    root: 'root', placeholders,
    load: async id => pages[id] ?? { error: '页面不可用' },
  })
  return renderHtml(tree, resolver)
}

test('props, defaults and the slot fill a Markdown template', async () => {
  const html = await render(':::include{#card title="你好"}\n**正文**\n:::', {
    card: { model: 'markdown', body: '## :param[title]\n\n来自 :param[who]{default="匿名"}\n\n::slot' },
  })
  expect(html).toContain('你好')
  expect(html).toContain('来自 匿名')
  expect(html).toContain('<strong>正文</strong>')
})

test('default slot content shows only when nothing is passed', async () => {
  const pages: Record<string, Page> = { t: { model: 'markdown', body: '前\n\n:::slot\n默认 :param[who]\n:::\n\n后' } }
  for (const md of ['::include{#t who="甲"}', ':::include{#t who="甲"}\n:::']) expect(await render(md, pages)).toContain('默认 甲')
  const html = await render(':::include{#t who="甲"}\n传入\n:::', pages)
  expect(html).toContain('传入')
  expect(html).not.toContain('默认')
  expect(html).not.toContain('directive-unknown')
  expect(await render(pages.t.body, pages, true)).toContain('默认')
  const marked = await expandTree(parseMd(pages.t.body), { root: 't', markers: true, load: async () => ({ error: '' }) })
  expect(renderHtml(marked, resolver)).toMatch(/<div data-myo-slot(="")?><p>默认/)
})

test('a missing prop is empty when included and a placeholder on the template itself', async () => {
  const pages = { t: { model: 'markdown' as const, body: 'A:param[x]B' } }
  expect(await render('::include{#t}', pages)).toContain('<p>AB</p>')
  expect(await render('A:param[x]B', pages, true)).toContain('prop-placeholder')
})

test('code keeps composition syntax as written', async () => {
  const html = await render('`::include{#t}`\n\n```md\n::include{#t}\n:param[x]\n```', { t: { model: 'markdown', body: 'EXPANDED' } })
  expect(html).not.toContain('EXPANDED')
  expect(html).toContain('::include{#t}')
})

test('the slot resolves in the including page, not in the template', async () => {
  const html = await render(':::include{#outer v="外层"}\n:::include{#inner v="内层"}\n:param[v]\n:::\n:::', {
    outer: { model: 'markdown', body: '::slot' },
    inner: { model: 'markdown', body: '[::slot]' },
  })
  // The innermost :param[v] belongs to the root page here, which has no props.
  expect(html).not.toContain('内层')
  expect(html).not.toContain('外层')
})

test('a cycle or a missing page only affects its own include', async () => {
  const html = await render('前\n\n::include{#a}\n\n::include{#gone}\n\n后', {
    a: { model: 'markdown', body: 'A\n\n::include{#a}' },
  })
  expect(html).toContain('前')
  expect(html).toContain('后')
  expect(html).toContain('循环嵌入')
  expect(html).toContain('页面不可用')
})

test('nesting stops at the depth limit', async () => {
  const pages: Record<string, Page> = {}
  for (let i = 0; i < 10; i++) pages['p' + i] = { model: 'markdown', body: `L${i}\n\n::include{#p${i + 1}}` }
  const html = await render('::include{#p0}', pages)
  expect(html).toContain(`L${MAX_DEPTH - 1}`)
  expect(html).not.toContain(`L${MAX_DEPTH + 1}`)
  expect(html).toContain('嵌入超过')
})

test('one template may be used any number of times, and only different pages count', async () => {
  const icon = { model: 'markdown' as const, body: '图标' }
  expect(await render(Array(200).fill(':include{#icon}').join(' '), { icon })).not.toContain('最多嵌入')
  const pages = Object.fromEntries(Array.from({ length: MAX_PAGES + 1 }, (_, i) => ['p' + i, icon]))
  const html = await render(Object.keys(pages).map(id => `::include{#${id}}`).join('\n\n'), pages)
  expect(html.split('图标').length - 1).toBe(MAX_PAGES)
  expect(html).toContain('最多嵌入')
})

test('a long text used over and over stops at the size limit', async () => {
  const html = await render('::include{#long}\n\n'.repeat(500), { long: { model: 'markdown', body: '字'.repeat(50_000) } })
  expect(html).toContain('嵌入内容过多')
  expect(html.length).toBeLessThan(3_000_000)
})

test('a TSX page becomes a component container that keeps its props and slot', async () => {
  const html = await render(':::include{#c n="3"}\n兜底 *内容*\n:::', { c: { model: 'tsx', body: 'export default () => null' } })
  expect(html).toContain('data-myo-component="c"')
  expect(html).toContain('data-props="{&#x22;n&#x22;:&#x22;3&#x22;}"')
  expect(html).toContain('<em>内容</em>')
})

test('ordinary text that looks like a directive is left alone', async () => {
  const html = await render('会议 10:30 开始，:prop 不带名字', {})
  expect(html).toContain('10<span class="directive-unknown">:30</span> 开始')
  expect(html).toContain(':prop</span> 不带名字')
})

test('slot copies count against the budget, so nested templates cannot blow up the tree', async () => {
  const pages: Record<string, Page> = {}
  // Each level passes ten copies of its slot down: 10^6 copies at the bottom without a budget.
  for (let i = 0; i < 5; i++) pages['t' + i] = { model: 'markdown', body: `:::include{#t${i + 1}}\n` + '::slot\n\n'.repeat(10) + ':::' }
  pages.t5 = { model: 'markdown', body: '::slot\n\n'.repeat(10) }
  const html = await render(':::include{#t0}\n' + 'x '.repeat(50) + '\n:::', pages)
  expect(html).toContain('嵌入内容过多')
  expect(html.length).toBeLessThan(2_000_000)
})

test('a prop right after a word is still composition syntax', () => {
  expect(composes('A:param[x]B')).toBe(true)
  expect(composes('普通的一段话')).toBe(false)
})

test('an inline include splices a one-paragraph page into the line', async () => {
  const pages = {
    job: { model: 'markdown' as const, body: '**:param[name]**' },
    long: { model: 'markdown' as const, body: '一段\n\n两段' },
  }
  expect(await render('我是:include{#job name="战士"}。', pages)).toContain('<p>我是<strong>战士</strong>。</p>')
  const bad = await render('看:include{#long}这里', pages)
  expect(bad).toMatch(/<p>看<span[^>]*>⚠ 行内嵌入的页面只能有一段文字<\/span>这里<\/p>/)
})

test('an inline TSX include is a span holding its label', async () => {
  const html = await render('我是:include[战士]{#icon job="warrior"}。', { icon: { model: 'tsx', body: '' } })
  expect(html).toMatch(/<p>我是<span class="myo-component" data-myo-component="icon" data-props="[^"]*warrior[^"]*">战士<\/span>。<\/p>/)
})

test('an include head reads and writes back the same', () => {
  for (const text of [':include{#job job="warrior"}', '::include{#B}', ':::include{#C t=\'say "hi"\'}', ':include[神射手]{#job job="archer"}']) {
    const parts = parseInclude(text)!
    expect(parts).not.toBeNull()
    expect(parseInclude(formatInclude(parts))).toEqual(parts)
  }
  expect(parseInclude('::include{#a v="x"}')).toEqual({ colons: '::', ref: 'a', props: { v: 'x' }, label: null })
  expect(formatInclude({ colons: ':', ref: 'a', props: { v: '他说"好"\'吧\'' }, label: null })).toBe(':include{#a v="他说&quot;好&quot;\'吧\'"}')
  expect(parseInclude(formatInclude({ colons: ':', ref: 'a', props: { v: '他说"好"\'吧\'' }, label: null }))!.props.v).toBe('他说"好"\'吧\'')
})

test('a value with line breaks, braces or entities stays one line and comes back whole', async () => {
  const v = '一\n二 {x} &lt; "引" \'号\''
  const head = formatInclude({ colons: '::', ref: 't', props: { v }, label: null })
  expect(head).not.toContain('\n')
  expect([...head.matchAll(INCLUDE_HEAD_RE)][0][0]).toBe(head)
  expect(parseInclude(head)!.props.v).toBe(v)
  expect(await render('::include{#t v="一&#10;二"}', { t: { model: 'markdown', body: ':param[v]' } })).toMatch(/一<br>\s*二/)
})

test(':prop is the page being read, also inside a template, and never a param of the same name', async () => {
  const properties = {
    schema: { properties: [
      { id: 'a', name: '生力', type: 'number' as const }, { id: 'b', name: '称号', type: 'text' as const }, { id: 'c', name: '阵营', type: 'multi_select' as const, options: [{ id: 'x', name: '光', color: '' }, { id: 'y', name: '暗', color: '' }] },
      { id: 'd', name: '底牌', type: 'text' as const, internal: true },
    ] },
    props: { a: 0, c: ['x', 'y'], d: '机密' },
  }
  const load = async () => ({ model: 'markdown' as const, body: ':param[生力]/:prop[生力]/:prop[阵营]/:prop[称号]{default="无"}/:prop[底牌]/:prop[不存在]' })
  const out = await expandTree(parseMd('::include{#t 生力="传入"}'), { root: 'root', load, properties })
  expect(renderHtml(out, { page: () => null, file: id => id })).toContain('传入/0/光、暗/无//')
})

test(':prop leaves out related pages the reader may not see, id included', async () => {
  const properties = { schema: { properties: [{ id: 'r', name: '宿敌', type: 'relation' as const }] }, props: { r: ['open', 'secret'] }, readable: new Set(['open']) }
  const out = await expandTree(parseMd(':prop[宿敌]'), { root: 'root', load: async () => ({ error: '' }), properties })
  expect(JSON.stringify(out)).toContain('open')
  expect(JSON.stringify(out)).not.toContain('secret')
})

test('in a page imported into TSX, :prop waits for the page being read at any depth; :param of an include does not', async () => {
  const load = async () => ({ model: 'markdown' as const, body: ':param[a] :prop[生力]{default="?"}' })
  const properties = { schema: { properties: [{ id: 'a', name: '生力', type: 'number' as const }] }, props: { a: 5 } }
  const html = renderHtml(await expandTree(parseMd('::include{#t a="传入"}'), { root: 'root', load, properties, markers: true }), resolver)
  expect(html).toContain('传入')
  expect(html).toContain('data-myo-prop="生力"')
  expect(html).not.toContain('5')
})
