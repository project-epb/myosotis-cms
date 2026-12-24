import { expect, test } from 'bun:test'
import * as Y from 'yjs'
import { applyTextDiff } from '../src/server/core/body'
import { anchorRanges, changeRanges, joinRanges } from '../src/shared/changeRanges'

const long = '这一段很长，前后都没有改动，用来把两处改动隔开。'

test('a write reports each place it changed, in the new text', () => {
  const text = new Y.Doc().getText('t')
  text.insert(0, `甲乙丙\n${long}\n删掉我\n${long}`)
  const next = `甲改丙\n${long}\n\n${long}新加的`
  const ranges = applyTextDiff(text, next)
  expect(text.toString()).toBe(next)
  expect(ranges.map(r => next.slice(r.from, r.to))).toEqual(['改', '', '新加的'])
})

test('the places move with later typing and leave it out', () => {
  const text = new Y.Doc().getText('t')
  text.insert(0, `${long}结尾`)
  const kept = anchorRanges(text, applyTextDiff(text, `${long}换了`))
  text.insert(text.length, '后来打的')
  text.insert(0, '前面打的')
  expect(changeRanges(text, kept).map(r => text.toString().slice(r.from, r.to))).toEqual(['换了'])
})

test('too many scattered places join until they fit', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ from: i * 20, to: i * 20 + 2 }))
  const out = joinRanges(many)
  expect(out.length).toBeLessThanOrEqual(60)
  expect([out[0].from, out.at(-1)!.to]).toEqual([0, 499 * 20 + 2])
})
