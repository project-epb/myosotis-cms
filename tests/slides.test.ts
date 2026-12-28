import { expect, test } from 'bun:test'
import { composeSlides, slideHtml, slidesTree } from '../src/shared/slide-render'
import { isHidden, looksLikeSlides, parseDeck, slideAt, slidesMarkdown, readersSource } from '../src/shared/slides'

const body = (md: string) => parseDeck(md).slides.map(s => s.slots[0].md)

test('--- ends a slide, and opens frontmatter when a line follows it directly', () => {
  const { slides } = parseDeck('---\ntheme: x\n---\n\n# A\n\n---\nlayout: center\nclass: big\n---\n\n# B\n\n---\n\n# C')
  expect(slides.map(s => s.slots[0].md)).toEqual(['# A', '# B', '# C'])
  expect(slides[1].data).toEqual({ layout: 'center', class: 'big' })
  expect(slides[2].data).toEqual({})
})

test('--- inside code and comments does not end a slide', () => {
  expect(body('```yaml\n---\na: 1\n---\n```\n\n---\n\nB')).toHaveLength(2)
  expect(body('A\n\n<!--\n---\n\nx\n-->\n\nmore\n\n---\n\nB')).toHaveLength(2)
  expect(body('~~~\n---\n~~~')).toHaveLength(1)
})

test('text right above --- is not a heading', () => {
  expect(body('A\n---\n\nB')).toEqual(['A', 'B'])
})

test('broken frontmatter only spoils its own slide', () => {
  const { slides } = parseDeck('A\n\n---\nlayout: [\n---\n\nB\n\n---\nlayout: end\n---\n\nC')
  expect(slides[1].problem).toBeTruthy()
  expect(slides[1].slots[0].md).toBe('B')
  expect(slides[2].data.layout).toBe('end')
})

test('the comment that ends a slide is its note, others are not', () => {
  const { slides } = parseDeck('A\n\n<!-- first -->\n\nmore\n\n<!--\nsay *this*\n-->\n\n---\n\n<!-- not at the end -->\n\nB')
  expect(slides[0].note).toBe('say *this*')
  expect(slides[0].slots[0].md).toContain('more')
  expect(slides[1].note).toBeNull()
})

test('readers get the source without the notes', () => {
  const md = '---\nlayout: cover\n---\n\nA\n\n<!-- SECRET one -->\n\n---\n\nB\n\n<!--\nSECRET\ntwo\n-->\n\n---\n\nC'
  const out = readersSource(md)
  expect(out).not.toContain('SECRET')
  expect(parseDeck(out).slides.map(s => [s.data, s.slots])).toEqual(parseDeck(md).slides.map(s => [s.data, s.slots]))
  expect(slidesMarkdown(parseDeck(md).slides)).not.toContain('SECRET')
})

test('::name:: sends what follows to a slot, not inside code', () => {
  const [s] = parseDeck('L\n\n::right::\n\nR\n\n```\n::left::\n```\n\n::default::\n\nL2').slides
  expect(s.slots).toEqual([{ name: 'default', md: 'L\n\n\nL2' }, { name: 'right', md: 'R\n\n```\n::left::\n```' }])
})

test('defaults apply to every slide, its own settings win', () => {
  const { slides, settings } = parseDeck('---\naspectRatio: 4/3\ncanvasWidth: 800\ndefaults:\n  layout: center\n---\n\nA\n\n---\nlayout: end\n---\n\nB')
  expect(slides.map(s => s.data.layout)).toEqual(['center', 'end'])
  expect(settings.ratio).toBeCloseTo(4 / 3)
  expect(settings.width).toBe(800)
})

test('the cursor finds its slide', () => {
  const { slides } = parseDeck('A\n\n---\n\nB\n\n---\nlayout: end\n---\n\nC')
  expect([0, 2, 4, 6, 10].map(l => slideAt(slides, l))).toEqual([0, 0, 1, 2, 2])
})

test('themeConfig becomes variables, and cannot break out of its declaration', () => {
  const { settings } = parseDeck('---\nthemeConfig:\n  primary: "#5d8392"\n  size: 3\n  a: "red; position: fixed"\n  b: url(https://x)\n  "c}": red\n---\n\nA')
  expect(settings.vars).toEqual({ '--slide-primary': '#5d8392', '--slide-size': '3' })
})

const lay = (md: string, layouts: [string, string][] = [], model: 'markdown' | 'tsx' = 'markdown') => composeSlides(parseDeck(md), {
  root: 'ROOT', load: async () => ({ error: 'none' }), styles: new Map(),
  theme: { styles: new Map(), layouts: new Map(layouts.map(([name, body]) => [name, { id: `L-${name}`, model, body }])) },
})
const resolver = { page: () => null, file: (id: string) => `/files/${id}` }

test("a theme's layout takes the slots and settings, and wins over the built-in one", async () => {
  const [s] = await lay('---\nlayout: two-cols\nwho: "*Ann*"\n---\n\nL :include{#x}\n\n::right::\n\nR', [['two-cols', 'by :param[who]\n\n::slot{name="right"}\n\n::slot\n\n:::slot{name="foot"}\nnone\n:::']])
  const html = slideHtml(s, resolver)
  expect(html).toContain('by *Ann*')
  expect(html.indexOf('<p>R</p>')).toBeLessThan(html.indexOf('<p>L '))
  expect(html).toContain('<p>none</p>')
})

test('a layout that does not exist falls back, and no slot is lost', async () => {
  const [, s] = await lay('A\n\n---\nlayout: nope\n---\n\nB\n\n::side::\n\nC')
  expect([s.layout, s.missing]).toEqual(['default', 'nope'])
  expect(slideHtml(s, resolver)).toContain('<p>C</p>')
})

test('what settings say cannot break out of the attributes', async () => {
  const [s] = await lay('---\nclass: \'a" onload="x\'\nbackground: \'red;position:fixed\'\nimage: \'https://x/a")}b.png\'\n---\n\nA')
  const tag = slideHtml(s, resolver).split('>')[0]
  expect(tag).not.toContain('" onload="')
  expect(tag).not.toContain('position')
  expect(tag).toContain('url(&quot;https://x/a%22)}b.png&quot;)')
})

test(':::clicks steps through items, :::click is one step', async () => {
  const [s] = await lay(':::clicks\n- a\n- b\n:::\n\n:::click\nc\n\nd\n:::')
  expect(slideHtml(s, resolver).match(/class="click"/g)).toHaveLength(3)
})

test('tells slides from a post with front matter and rules', () => {
  expect(looksLikeSlides('---\ntheme: x\n---\n\n# A\n\n---\n\nB')).toBe(true)
  expect(looksLikeSlides('# A\n\n---\nlayout: center\n---\n\nB')).toBe(true)
  expect(looksLikeSlides('---\nlayout: post\ntitle: Hi\n---\n\nText\n\n---\n\nMore\n\n---\n\nEnd')).toBe(false)
  expect(looksLikeSlides('Text\n\n```yaml\n---\nlayout: end\n---\n```\n\n---\n\nMore')).toBe(false)
})

test('readers get no slide left out of the show, and the rest keeps its places', () => {
  const md = 'A\n\n---\nhide: true\n---\n\nGONE\n\n---\n\nB\n\n---\ndisabled: true\n---\nGONE\n\n---\nlayout: end\n---\n\nC\n\n---\nhide: true\n---\n\nGONE'
  const out = readersSource(md)
  expect(out).not.toContain('GONE')
  expect(parseDeck(out).slides.map(s => [s.data, s.slots[0].md])).toEqual([[{}, 'A'], [{}, 'B'], [{ layout: 'end' }, 'C']])
  expect(JSON.stringify(slidesTree(parseDeck(md)))).not.toContain('GONE')
})

test('a first slide left out keeps the settings of the deck', () => {
  const out = readersSource('---\ntheme: x\nhide: true\n---\n\nGONE\n\n---\n\nB')
  expect(out).not.toContain('GONE')
  const deck = parseDeck(out)
  expect([deck.settings.theme, deck.slides.map(isHidden)]).toEqual(['x', [true, false]])
})
