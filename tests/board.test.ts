import { describe, expect, test } from 'bun:test'
import { boardColumns, dropPlace } from '../src/shared/board'
import type { PropertyDef } from '../src/shared/model'

const group: PropertyDef = { id: 'p', name: '状态', type: 'select', options: [{ id: 'todo', name: '待办', color: 'gray' }, { id: 'done', name: '完成', color: 'green' }] }
const row = (id: string, value?: unknown) => ({ id, props: value === undefined ? {} : { p: value as string } })
const shape = (rows: ReturnType<typeof row>[]) => boardColumns(rows, group).map(c => [c.option?.id ?? null, c.rows.map(r => r.id)])

describe('boardColumns', () => {
  test('groups by option, in option order, keeping row order', () => {
    expect(shape([row('a', 'done'), row('b', 'todo'), row('c', 'done')])).toEqual([['todo', ['b']], ['done', ['a', 'c']]])
  })
  test('no value, null, a deleted option and a list left by another type are unset, first', () => {
    expect(shape([row('a'), row('b', null), row('c', 'gone'), row('d', ['todo']), row('e', 'todo')])).toEqual([[null, ['a', 'b', 'c', 'd']], ['todo', ['e']], ['done', []]])
  })
})

describe('dropPlace', () => {
  // Two columns interleaved in the manual order: X = a c e, Y = b d.
  const ids = ['a', 'b', 'c', 'd', 'e']
  test('above a card, or after the last one', () => {
    expect(dropPlace(ids, ['a', 'c', 'e'], 'd', 'a')).toEqual({ target: 'a', side: 'before' })
    expect(dropPlace(ids, ['a', 'c', 'e'], 'b', null)).toEqual({ target: 'e', side: 'after' })
  })
  test('nothing to change when the card already sorts there', () => {
    expect(dropPlace(ids, ['a', 'c', 'e'], 'b', 'c')).toBeNull()
    expect(dropPlace(ids, ['b', 'd'], 'e', null)).toBeNull()
    expect(dropPlace(ids, ['a', 'c', 'e'], 'c', 'e')).toBeNull()
    expect(dropPlace(ids, [], 'b', null)).toBeNull()
  })
  test('within its own column', () => {
    expect(dropPlace(ids, ['a', 'c', 'e'], 'e', 'a')).toEqual({ target: 'a', side: 'before' })
    expect(dropPlace(ids, ['a', 'c', 'e'], 'a', null)).toEqual({ target: 'e', side: 'after' })
  })
})
