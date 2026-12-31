import { describe, expect, it } from 'bun:test'
import { START, walk, type State, type World } from '../src/client/ui/doc/split-walk'

// 1000 level, a gallery of 200 beside 800, 1000 level, tabs of 900 beside 300, 1000 level; panes of 600.
const world: World = {
  blocks: [
    { from: 10, head: { left: 1000, right: 1000 }, tail: { left: 1200, right: 1800 }, short: 'left', bottom: 1200 },
    { from: 20, head: { left: 2200, right: 2800 }, tail: { left: 3100, right: 3100 }, short: 'right', bottom: 3100 },
  ],
  max: { left: 3500, right: 3500 }, height: 600, edge: 50,
}
const go = (s: State, side: 'left' | 'right', by: number) => { const { rest: _, late: __, ...next } = walk(world, s, side, by); return next }

describe('walk', () => {
  it('goes together, or one side stays, whichever pane is scrolled and in whatever steps', () => {
    for (const side of ['left', 'right'] as const) for (const step of [7, 90, 640]) for (const dir of [1, -1]) {
      let s: State = dir > 0 ? START : { at: { left: 3500, right: 3500 }, i: 2, torn: false, hand: false }
      for (let n = 0; n < 1000 && walk(world, s, side, dir * step).rest < step; n++) {
        const next = go(s, side, dir * step), l = (next.at.left - s.at.left) * dir, r = (next.at.right - s.at.right) * dir
        expect(Math.min(l, r)).toBeGreaterThanOrEqual(0)
        expect(Math.max(l, r)).toBeLessThanOrEqual(step + 0.01)
        s = next
      }
      expect(s.at).toEqual(dir > 0 ? world.max : { left: 0, right: 0 })
    }
  })
  it('stops the shorter side at the upper line going down, at the lower going up', () => {
    const down = go(START, 'right', 1300)
    expect(down).toMatchObject({ torn: true, at: { left: 950, right: 1300 } })
    expect(go(down, 'right', -200).at).toEqual({ left: 950, right: 1100 })
    const past = go(down, 'right', 700)
    expect(past).toMatchObject({ torn: false, i: 1 })
    expect(1200 - past.at.left).toBe(1800 - past.at.right)
    // Its last line is 550 below the top by then.
    expect(go(past, 'right', -1000)).toMatchObject({ torn: true, at: { left: 650, right: 1000 } })
  })
  it('moves the shorter side by hand without the longer', () => {
    const torn = go(START, 'right', 1300)
    expect(go({ ...torn, hand: true }, 'left', -100).at).toEqual({ left: 850, right: 1300 })
  })
  it('makes up for what sets the sides apart in the next wait only', () => {
    const off: State = { ...START, at: { left: 500, right: 460 } }
    expect(go(off, 'left', 300).at).toEqual({ left: 800, right: 760 })
    const s = go(off, 'right', 1500)
    expect(1200 - s.at.left).toBe(1800 - s.at.right)
  })
  it('owes the other side what the one already scrolled could not wait for', () => {
    expect(walk(world, START, 'left', 1000, true)).toMatchObject({ at: { left: 1000, right: 1600 }, late: 600 })
  })
})
