import { expect, test } from 'bun:test'
import * as Y from 'yjs'
import { bodyOf, planTextDiff } from '../src/server/core/body'
import { changeRanges } from '../src/shared/changeRanges'

const docOf = (body: string) => { const d = new Y.Doc(); d.getText('main').insert(0, body); return d }

test('a planned change leaves the document alone, whatever becomes of it', () => {
  const doc = docOf('one two three')
  const before = Y.encodeStateAsUpdate(doc)
  planTextDiff(doc, 'one 2 three')
  expect(doc.getText('main').toString()).toBe('one two three')
  expect(Y.encodeStateAsUpdate(doc)).toEqual(before)
})

test('applied later, it merges with what was typed in between', () => {
  const doc = docOf('one two three'), text = doc.getText('main')
  const { update, changes } = planTextDiff(doc, 'one 2 three')
  text.insert(0, '> ')
  text.insert(text.length, '!')
  // What a save asked for during the wait stores once the change is in the database.
  expect(bodyOf(Y.encodeStateAsUpdate(doc), update)).toBe('> one 2 three!')
  Y.applyUpdate(doc, update)
  expect(text.toString()).toBe('> one 2 three!')
  expect(changeRanges(text, changes).map(r => text.toString().slice(r.from, r.to))).toEqual(['2'])
})
