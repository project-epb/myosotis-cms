import { expect, test } from 'bun:test'
import { documentTitle } from '../src/shared/page-meta'

test('a page named like its site is not named twice', () => {
  expect(documentTitle('Myosotis', 'Myosotis')).toBe('Myosotis')
  expect(documentTitle('Myosotis ', 'Myosotis')).toBe('Myosotis')
  expect(documentTitle('角色', 'Myosotis')).toBe('角色 · Myosotis')
  expect(documentTitle('', 'Myosotis')).toBe('未命名 · Myosotis')
  expect(documentTitle('角色', '')).toBe('角色')
})
