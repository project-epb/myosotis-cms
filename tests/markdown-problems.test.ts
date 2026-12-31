import { expect, test } from 'bun:test'
import { markdownProblems, slidesProblems } from '@/client/ui/doc/markdownProblems'

/** The line each problem is on, from 1, and a word of what it says. */
const at = (md: string, find = markdownProblems) => find(md).map(p => md.slice(0, p.from).split('\n').length)
const says = (md: string) => markdownProblems(md).map(p => p.message).join('\n')

test('what is written right is left alone', () => {
  expect(at('::::tabs\n:::tab[a *b*]\nx\n:::\n\n:::tab[b]\ny :page{#a} :span[x]{.c-red}\n:::\n::::')).toEqual([])
  expect(at('- :::callout{icon="}"}\n  x\n  :::\n\n> :::callout\n> x\n> :::\n\nz')).toEqual([])
  expect(at('比例 3:4，10:30{x，a:b[c]\n\n:::slot[a]\nx\n:::\n\n```\n:::callout{\n```\n')).toEqual([])
})

test('an opening missing a bracket is marked, and its end is not', () => {
  expect(at('a\n\n:::callout{icon="x"\nb\n:::')).toEqual([3])
  expect(says(':::callout{icon="x"\nb\n:::')).toContain('漏写末尾 `}`')
  expect(says(':::toggle[x\nb\n:::')).toContain('漏写末尾 `]`')
  expect(says(':::callout{icon="x}\nb\n:::')).toContain('引号')
  expect(says('a :span[b]{.c-red c')).toContain('漏写末尾 `}`')
})

test('a block nothing closes is marked where it opens', () => {
  expect(at('a\n\n:::callout\nb\n\n# c')).toEqual([3])
  expect(at('::::tabs\n:::tab[a]\nx\n\n:::tab[b]\ny\n:::\n::::')).toEqual([2])
  // The end of the block around it is its end too: the page comes out right.
  expect(at('::::tabs\n:::tab[a]\nx\n\n::::\nend')).toEqual([])
})

test('a block with no more colons than the one inside is told to have more', () => {
  expect(at(':::tabs\n:::tab[a]\nx\n:::\n:::')).toEqual([1])
  expect(says(':::tabs\n:::tab[a]\nx\n:::\n:::')).toContain('::::tabs')
})

test('a `:::` left over is marked', () => {
  expect(at('x\n\n:::')).toEqual([3])
})

test('slides are read one at a time', () => {
  expect(at('---\ntheme: a\n---\n\n# a\n\n---\n\n:::callout\nx\n\n---\n\n# b', slidesProblems)).toEqual([9])
})
