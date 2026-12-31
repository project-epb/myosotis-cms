import { expect, test } from 'bun:test'
import { blockLines } from '@/client/ui/doc/directiveTint'

const depths = (md: string) => blockLines(md.split('\n')).map(l => l.depth).join('')

test('each line knows how many blocks hold it', () => {
  expect(depths('a\n::::columns\n:::column\nx\n:::\n\n:::column\ny\n:::\n::::\nb')).toBe('01222122210')
})

test('colons in code are text, and what nothing closes is not a block', () => {
  expect(depths(':::callout\n```\n:::\n```\nx\n:::\ny')).toBe('1111110')
  expect(depths(':::callout\nx\n\ny')).toBe('0000')
})

test('each end of a block knows the other', () => {
  const pairs = (md: string) => blockLines(md.split('\n')).map(l => l.pair ?? '-').join('')
  expect(pairs('::::tabs\n:::tab[a]\nx\n:::\n:::tab[b]\n:::\n::::')).toBe('63-1540')
  expect(pairs(':::callout\nx')).toBe('--')
})
