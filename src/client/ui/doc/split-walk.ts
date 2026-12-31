/** How the two panes of the split view go together (SplitView). Heights are from the top of what a pane scrolls. */

export type Side = 'left' | 'right'
export const SIDES = ['left', 'right'] as const
export const other = (side: Side): Side => side === 'left' ? 'right' : 'left'

/** A block that is not as high on one side as on the other. Its tail is where the next block starts. */
export interface Uneven { from: number, head: Record<Side, number>, tail: Record<Side, number>, short: Side, /** Where the shorter side's last line ends. */ bottom: number }
export interface World {
  blocks: Uneven[]
  /** How far each pane scrolls. */
  max: Record<Side, number>
  height: number
  /** How far from the top and from the bottom the shorter side stops. */
  edge: number
}
export interface State {
  at: Record<Side, number>
  /** The uneven block that comes next: it is stuck to its other side by its head, the one before it by its tail, and what is between them is level. */
  i: number
  torn: boolean
  /** The shorter side of the torn block is moved by itself. */
  hand: boolean
}

export const START: State = { at: { left: 0, right: 0 }, i: 0, torn: false, hand: false }

/**
 * `side` is scrolled by `by`. The other goes exactly as far, or one of them stays:
 * - downwards both go until the head of an uneven block is at the upper line; there it is torn off, its shorter side stays and the
 *   longer goes until their tails are level and stick;
 * - upwards the same mirrored: from where the shorter side's end is at the lower line, until their heads are level;
 * - whatever else sets them apart is made up for in these waits too, and nowhere else;
 * - when one is at its start or end the other goes on to its own.
 *
 * `free`: `side` has moved already and cannot stay; what the other should have gone meanwhile is `late`.
 * Returns the new state, and as `rest` what is left when both are at the end.
 */
export function walk(world: World, state: State, side: Side, by: number, free = false): State & { rest: number, late: number } {
  const { blocks, max, height, edge } = world, down = by > 0, sign = down ? 1 : -1, at = { ...state.at }
  let { i, torn, hand } = state, rest = Math.abs(by), late = 0
  const room = (x: Side) => Math.max(0, down ? max[x] - at[x] : at[x])
  /** One side by itself, `far` or as far as it gets; whether it got there. */
  const alone = (x: Side, far: number) => {
    const all = Math.min(far, room(x)), counts = x === side || !free, n = counts ? Math.min(all, rest) : all
    at[x] += sign * n
    if (counts) rest -= n; else late += n
    return all - n < 0.01
  }
  for (;;) {
    const u = blocks[i]
    if (torn && u) {
      const o = other(u.short), apart = (end: 'head' | 'tail', a: Side, b: Side) => u[end][a] - at[a] - u[end][b] + at[b]
      if (hand && side === u.short) {
        if (!alone(side, Math.max(0, down ? apart('head', side, o) : apart('tail', o, side)))) break
        if (!down) i++
      } else {
        const d = sign * apart(down ? 'tail' : 'head', 'right', 'left')
        // Positions are whole pixels of the screen, a third or a quarter of ours on some; less is what adding them up leaves.
        if (Math.abs(d) >= 0.1 && !alone(d > 0 ? 'right' : 'left', Math.abs(d))) break
        if (down) i++
      }
      torn = hand = false
    }
    const next = blocks[down ? i : i - 1], both = Math.min(room('left'), room('right'))
    const far = next ? Math.max(0, down ? next.head[next.short] - at[next.short] - edge : at[next.short] + height - edge - next.bottom) : Infinity
    const n = Math.min(rest, both, far)
    at.left += sign * n; at.right += sign * n; rest -= n
    if (n < Math.min(both, far) - 0.01) break
    if (!next) { for (const x of SIDES) alone(x, room(x)); break }
    torn = true
    if (!down) i--
  }
  return { at, i, torn, hand, rest, late }
}
