import { expect, test } from 'bun:test'
import { report, type Found } from '../src/component-types/report'

const errors = (n: number, of = (i: number) => `error ${i}`): Found[] => Array.from({ length: n }, (_, i) => ({ line: i + 1, message: of(i) }))

test('past a syntax error nothing else is told, whichever is found first', () => {
  const [told] = report([[{ line: 1, message: 'Cannot import this page.' }, { line: 9, message: "'}' expected.", syntax: true }, { line: 2, message: 'later', syntax: true }]])
  expect(told).toHaveLength(1)
  expect(told[0]).toStartWith("line 9: syntax error: '}' expected.")
})

test('the same error is told once, with its first lines; twice on a line counts once', () => {
  expect(report([[...errors(7, () => 'same'), ...errors(7, () => 'same'), { line: 3, message: 'other' }]]))
    .toEqual([['lines 1, 2, 3, 4, 5 and 2 more: same', 'line 3: other']])
})

test('of a chain of causes, the first and the innermost are left', () => {
  const chain = 'No overload matches.\n  Overload 1 of 2.\n    One.\n      The cause.\n  Overload 2 of 2.\n    Two.'
  expect(report([[{ line: 1, message: chain }]])).toEqual([['line 1: No overload matches. The cause.']])
})

test('a long type does not push out the cause, and no entry is longer than 300 characters', () => {
  const [[told]] = report([[{ line: 1, message: `Type '${'😀'.repeat(400)}' is not assignable.\n  Property 'x' is missing.` }]])
  expect([...told]).toHaveLength(300)
  expect(told).toEndWith("… Property 'x' is missing.")
  expect([...report([[{ line: 1, message: 'a'.repeat(400) + '\n  ' + 'b'.repeat(400) }]])[0][0]].length).toBeLessThanOrEqual(300)
})

test('at most 8 a page and 20 a call; what is left out is counted', () => {
  const told = report([errors(9), errors(8), errors(6), [], errors(1)])
  expect(told.map(t => t.length)).toEqual([9, 8, 5, 0, 1])
  expect([told[0][8], told[2][4], told[4][0]]).toEqual(['1 more error not shown', '2 more errors not shown', '1 more error not shown'])
})
