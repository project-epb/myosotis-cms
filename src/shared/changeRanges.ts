import * as Y from 'yjs'

// Where an agent's last write changed a body, kept in its awareness state as Yjs relative positions, so the
// places stay right while others type.

export interface TextRange { from: number, to: number }
export interface ChangeAnchor { anchor: unknown, head: unknown }

const MAX_RANGES = 60

/** Joins ranges with only a few characters between them: a rewritten sentence differs in scattered characters. */
export function joinRanges(ranges: TextRange[], gap = 8, max = MAX_RANGES): TextRange[] {
  const out: TextRange[] = []
  for (const r of ranges) {
    const last = out.at(-1)
    if (last && r.from - last.to <= gap) last.to = Math.max(last.to, r.to)
    else out.push({ ...r })
  }
  return out.length > max ? joinRanges(out, gap * 4, max) : out
}

export const anchorRanges = (text: Y.Text, ranges: TextRange[]): ChangeAnchor[] => ranges.map(r => ({
  anchor: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, r.from)),
  // Bound to the character before it: text typed after the change is not part of it.
  head: Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, r.to, -1)),
}))

export function changeRanges(text: Y.Text, changes: unknown): TextRange[] {
  if (!Array.isArray(changes) || !text.doc) return []
  const at = (p: unknown) => {
    const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p), text.doc!)
    return abs?.type === text ? abs.index : null
  }
  return (changes as ChangeAnchor[]).flatMap(c => { const from = at(c.anchor), to = at(c.head); return from === null || to === null ? [] : [{ from: Math.min(from, to), to: Math.max(from, to) }] })
}
