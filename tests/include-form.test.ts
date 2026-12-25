import { expect, test } from 'bun:test'
import { INCLUDE_HEAD_RE, parseInclude } from '../src/shared/include'
import { applyChanges, includeContainers, includePlace, rewriteInclude, roomFor, type IncludeForm } from '../src/shared/include-form'

function headOf(doc: string) {
  const m = [...doc.matchAll(INCLUDE_HEAD_RE)].find(m => m[0].includes('#x'))!
  return { head: { from: m.index, to: m.index + m[0].length }, parts: parseInclude(m[0])! }
}
/** Rewrites the include naming `#x`; `|` marks where the cursor goes. Null when that form is refused. */
function to(doc: string, form: IncludeForm | null) {
  const { head, parts } = headOf(doc), r = rewriteInclude(doc, head, parts, form && parts, form ?? undefined)
  if (!r) return null
  const out = applyChanges(doc, r.changes)
  return `${out.slice(0, r.cursor)}|${out.slice(r.cursor)}`
}
const forms = (doc: string) => { const { head, parts } = headOf(doc); return includePlace(doc, head, parts).forms.join() }

test('an include around content ends where the renderer ends it', () => {
  const ends = (doc: string) => includeContainers(doc).map(c => doc.slice(c.open.from).split('\n').length - doc.slice(c.close.from).split('\n').length)
  expect(ends(':::include{#x}\n一\n:::\n\n乙')).toEqual([2])
  expect(ends(':::include{#x}\n一')).toEqual([])
  expect(ends('::::include{#x}\n:::callout\n一\n:::\n::::')).toEqual([4])
  expect(ends('1. ```sh\n   ls\n   ```\n\n:::include{#x}\n字\n:::')).toEqual([2])
  expect(ends('```\n:::include{#x}\n:::\n```')).toEqual([])
  expect(ends(':::include{#x}\n```\n> :::')).toEqual([])
  expect(ends('::::include{#x}\n:::callout\n一\n:::')).toEqual([])
  expect(ends('- :::include{#x}\n  字\n  :::\n- 二')).toEqual([2])
  expect(ends('> :::include{#x}\n> 字\n> :::')).toEqual([2])
})

test('an include changes form where it is', () => {
  expect(to('甲\n\n::include{#x a="1"}\n\n乙', 'container')).toBe('甲\n\n:::include{#x a="1"}\n|\n:::\n\n乙')
  expect(to('甲\n\n::include{#x}\n\n乙', 'inline')).toBe('甲\n\n:include{#x}|\n\n乙')
  expect(to('前 :include[字]{#x} 后', 'container')).toBe('前\n\n:::include{#x}\n字|\n:::\n\n后')
  expect(to('前 :include{#x} 后', 'block')).toBe('前\n\n::include{#x}|\n\n后')
  expect(to('甲\n:include{#x}\n乙', 'block')).toBe('甲\n\n::include{#x}|\n\n乙')
  expect(to(':::include{#x}\n**字**\n:::', 'inline')).toBe(':include[**字**]{#x}|')
  expect(to(':::include{#x}\n\n:::\n\n乙', 'block')).toBe('::include{#x}|\n\n乙')
  expect(to('- ::include{#x}\n- 二', 'container')).toBe('- :::include{#x}\n  |\n  :::\n- 二')
  expect(to('> 前 :include{#x} 后', 'block')).toBe('> 前\n>\n> ::include{#x}|\n>\n> 后')
})

test('next to other blocks an inline include gets a paragraph of its own', () => {
  expect(to('甲\n::include{#x}\n乙', 'inline')).toBe('甲\n\n:include{#x}|\n\n乙')
  expect(to(':::include{#x}\n一\n:::\n---\n乙', 'inline')).toBe(':include[一]{#x}|\n\n---\n乙')
})

test('forms that would lose content or break what is around are refused', () => {
  expect(forms(':::include{#x}\n一\n\n二\n:::')).toBe('container')
  expect(forms(':::include{#x}\n一\n:::')).toBe('inline,container')
  expect(forms('前 :include[字]{#x}')).toBe('inline,container')
  expect(forms('前 :include{#x}')).toBe('inline,block,container')
  for (const doc of ['# 标 :include{#x}', '标 :include{#x}\n---', '| a |\n|---|\n| :include{#x} |', '**前 :include{#x} 后**', '[前 :include{#x}](https://a.b)', ':::toggle[标 :include{#x}]\n正文\n:::', '前 :include{#x} - 后'])
    expect([doc, forms(doc)]).toEqual([doc, 'inline'])
  expect(forms('::include{#x} 字')).toBe('block')
  for (const content of ['---', '- 项', '字\\', '[a](b)']) expect([content, forms(`:::include{#x}\n${content}\n:::`)]).toEqual([content, 'container'])
})

test('removing a container leaves its content, apart from its neighbours, and no stray colons', () => {
  expect(to('甲\n\n:::include{#x}\n一\n:::\n\n乙', null)).toBe('甲\n\n|一\n\n乙')
  expect(to('甲\n:::include{#x}\n- 项\n:::\n乙', null)).toBe('甲\n\n|- 项\n\n乙')
  expect(to(':::include{#x}\n一\n:::\n---\n乙', null)).toBe('|一\n\n---\n乙')
  expect(to('::::include{#x}\n:::callout\n一\n:::\n::::', null)).toBe('|:::callout\n一\n:::')
  expect(to('- :::include{#x}\n  字\n  :::\n- 二', null)).toBe('- |字\n- 二')
  expect(to('> :::include{#x}\n> 字\n> :::', null)).toBe('> |字')
  expect(to('1. ```sh\n   ls\n   ```\n\n:::include{#x}\n字\n:::\n\n乙', null)).toBe('1. ```sh\n   ls\n   ```\n\n|字\n\n乙')
})

test('containers around a new one get enough colons to hold it', () => {
  expect(to('::::a\n:::b\n::include{#x}\n:::\n::::\n\n:::c\n:::', 'container')).toBe(':::::a\n::::b\n:::include{#x}\n|\n:::\n::::\n:::::\n\n:::c\n:::')
  expect(to(':::::a\n::include{#x}\n:::::', 'container')).toBe(':::::a\n:::include{#x}\n|\n:::\n:::::')
  expect(to(':::信息\n::include{#x}\n:::', 'container')).toBe('::::信息\n:::include{#x}\n|\n:::\n::::')
  expect(to('- :::callout\n  ::include{#x}\n  :::', 'container')).toBe('- ::::callout\n  :::include{#x}\n  |\n  :::\n  ::::')
})

test('colons written inside an include do not end it', () => {
  const room = (doc: string, size = 3) => { const at = doc.indexOf('^'), d = doc.replace('^', ''); return applyChanges(d, roomFor(d, at, size)) }
  expect(room(':::include{#x}\n一\n^\n:::')).toBe('::::include{#x}\n一\n\n::::')
  expect(room(':::include{#x}\n^\n:::', 4)).toBe(':::::include{#x}\n\n:::::')
  expect(room('::::callout\n:::include{#x}\n^\n:::\n::::')).toBe(':::::callout\n::::include{#x}\n\n::::\n:::::')
  // The colons are its end: it has none, or has borrowed that of what follows.
  for (const doc of [':::include{#x}\n一\n^', ':::include{#x}\n一\n^\n\n:::callout\n二\n:::', '::::include{#x}\n^\n::::', '^\n\n:::include{#x}\n:::']) expect(room(doc)).toBe(doc.replace('^', ''))
})
