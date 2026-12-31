import { describe, expect, it } from 'bun:test'
import { EditorState } from '@codemirror/state'
import type { EditorView, ViewUpdate } from '@codemirror/view'
import { sameBlocks } from '../src/client/ui/patch'
import { makeLag } from '../src/client/ui/doc/split-blocks'

describe('sameBlocks', () => {
  const same = (old: string, next: string) => sameBlocks([...old], [...next])
  it('keeps all but what was written in', () => {
    expect(same('abcde', 'abXde')).toEqual([0, 1, -1, 3, 4])
    expect(same('abcde', 'aXcYe')).toEqual([0, -1, 2, -1, 4])
  })
  it('follows blocks past ones put in, taken out or moved', () => {
    expect(same('abc', 'abXYc')).toEqual([0, 1, -1, -1, 2])
    expect(same('abcd', 'ad')).toEqual([0, 3])
    expect(same('abcd', 'bcda')).toEqual([1, 2, 3, -1])
  })
  it('uses no block twice where several are alike', () => {
    expect(same('aa', 'aaa')).toEqual([0, 1, -1])
    expect(same('aaa', 'aa')).toEqual([0, 1])
    expect(same('', 'a')).toEqual([-1])
  })
})

describe('makeLag', () => {
  /** Types `texts` one after another at the start. */
  const type = (doc: string, ...texts: string[]) => {
    const lag = makeLag()
    let state = EditorState.create({ doc })
    for (const insert of texts) {
      const { changes, state: next } = state.update({ changes: { from: 0, insert } })
      lag.edited({ startState: state, changes } as unknown as ViewUpdate)
      state = next
    }
    const at = () => { const b = { from: 2, to: 4 }; lag.follow(b); return b.from }
    return { lag, at, view: { state } as EditorView }
  }
  it('counts what was written after the text that is shown', () => {
    const { lag, at, view } = type('0123456', 'a', 'b', 'c')
    expect(at()).toBe(5)
    lag.shown('a0123456', view)
    expect(at()).toBe(4)
    lag.shown('cba0123456', view)
    expect(at()).toBe(2)
  })
})
