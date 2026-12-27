import { diffChars, diffLines } from 'diff'
import * as Y from 'yjs'
import { anchorRanges, joinRanges, type ChangeAnchor, type TextRange } from '@/shared/changeRanges'
import { HttpError } from './pages'

export interface BodyEdit { old_text: string, new_text: string, replace_all?: boolean }

/** Exact find-and-replace, applied in order; all succeed or the call fails with a message an agent can act on. */
export function applyEdits(body: string, edits: BodyEdit[]) {
  let out = body
  edits.forEach((e, i) => {
    const count = out.split(e.old_text).length - 1
    const which = edits.length > 1 ? `Edit ${i + 1}: ` : ''
    if (count === 0) throw new HttpError(400, `${which}old_text not found in the body (after earlier edits). Re-read the page and copy the text exactly.`)
    if (count > 1 && !e.replace_all) throw new HttpError(400, `${which}old_text occurs ${count} times. Include more surrounding text to make it unique, or set replace_all.`)
    out = e.replace_all ? out.split(e.old_text).join(e.new_text) : out.replace(e.old_text, () => e.new_text)
  })
  return out
}

const startsLine = (s: string, at: number) => at === 0 || s[at - 1] === '\n'

/**
 * Turn `text` into `next` with the smallest inserts and deletes, inside the caller's transaction. Replacing the
 * whole Y.Text instead would wipe out every concurrent edit and every collaborator's cursor anchor.
 * Returns the places changed, as ranges of `next` (empty ones where text was only removed).
 *
 * `byLine` for a canvas, whose lines are JSON: whole lines are replaced. Characters inserted inside a line that someone
 * else replaces at the same moment would outlive it as a fragment and break the line next to them.
 */
export function applyTextDiff(text: Y.Text, next: string, byLine = false): TextRange[] {
  const current = text.toString()
  if (current === next) return []
  // Common prefix and suffix are cut first: a typical edit touches one spot, and the diff is O(N·D).
  let start = 0
  while (start < current.length && start < next.length && current[start] === next[start]) start++
  let end = 0
  while (end < current.length - start && end < next.length - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end++
  if (byLine) {
    while (!startsLine(current, start)) start--
    while (end && !(startsLine(current, current.length - end) && startsLine(next, next.length - end))) end--
  }
  const from = current.slice(start, current.length - end), to = next.slice(start, next.length - end)
  // A rewrite too large to diff quickly replaces the changed middle as one block.
  const parts = (byLine ? diffLines(from, to, { timeout: 200 }) : diffChars(from, to, { timeout: 200 })) ?? [{ value: from, removed: true, added: false }, { value: to, added: true, removed: false }]
  let index = start
  const changed: TextRange[] = []
  for (const part of parts) {
    if (part.added) { text.insert(index, part.value); changed.push({ from: index, to: index + part.value.length }); index += part.value.length }
    else if (part.removed) { text.delete(index, part.value.length); changed.push({ from: index, to: index }) }
    else index += part.value.length
  }
  return joinRanges(changed)
}

/**
 * The change that turns the body of `doc` into `next`, worked out on a copy: `doc` stays as it is until the update is
 * applied to it, which merges with whatever was typed in between.
 */
export function planTextDiff(doc: Y.Doc, next: string, byLine = false): { update: Uint8Array, changes: ChangeAnchor[] } {
  const copy = new Y.Doc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  const text = copy.getText('main')
  const changed = copy.transact(() => applyTextDiff(text, next, byLine))
  return { update: Y.encodeStateAsUpdate(copy, Y.encodeStateVector(doc)), changes: anchorRanges(text, changed) }
}

/** The body these updates of one document add up to. */
export function bodyOf(...updates: Uint8Array[]) {
  const doc = new Y.Doc()
  for (const u of updates) Y.applyUpdate(doc, u)
  return doc.getText('main').toString()
}
