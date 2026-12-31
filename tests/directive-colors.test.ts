import { expect, test } from 'bun:test'
import { directiveParts } from '@/client/ui/doc/directiveColors'

const parts = (line: string, part: string) => directiveParts(line).filter(p => p.part === part).map(p => line.slice(p.from, p.to))

test('the name and the values of a block', () => {
  const line = '- :::callout[a {b}]{icon="}" .wide color=blue}'
  expect(parts(line, 'name')).toEqual([':::callout'])
  expect(parts(line, 'attrs')).toEqual(['{icon="}" .wide color=blue}'])
  expect(parts(line, 'key')).toEqual(['icon', 'color'])
  expect(parts(line, 'value')).toEqual(['"}"', '.wide', 'blue'])
})

test('those within a line, and nothing that only looks like one', () => {
  expect(parts('a :span[b]{.c-red} c :span[d]{#e}', 'value')).toEqual(['.c-red', '#e'])
  expect(directiveParts('比例 3:4，a:span[b]，:foo[c]，https://a.b/{c}')).toEqual([])
})
