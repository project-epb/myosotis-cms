import { expect, test } from 'bun:test'
import { parseDeck, slideAt, slidesMarkdown, withoutNotes } from '../src/shared/slides'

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
  const out = withoutNotes(md)
  expect(out).not.toContain('SECRET')
  expect(parseDeck(out).slides.map(s => [s.data, s.slots])).toEqual(parseDeck(md).slides.map(s => [s.data, s.slots]))
  expect(slidesMarkdown(parseDeck(md))).not.toContain('SECRET')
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
