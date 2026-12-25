import * as Y from 'yjs'

/** Makes `text` read `next` by replacing only what differs, so carets and other people's edits around it stay. */
export function setText(text: Y.Text, next: string) {
  const now = text.toString()
  if (now === next) return
  const most = Math.min(now.length, next.length)
  let head = 0, tail = 0
  while (head < most && now[head] === next[head]) head++
  // Never between the halves of a surrogate pair: Yjs would store each half as an unreadable character.
  if (/[\uD800-\uDBFF]/.test(now[head - 1] ?? '')) head--
  while (tail < most - head && now[now.length - 1 - tail] === next[next.length - 1 - tail]) tail++
  if (/[\uDC00-\uDFFF]/.test(now[now.length - tail] ?? '')) tail--
  text.doc!.transact(() => {
    if (now.length - head - tail > 0) text.delete(head, now.length - head - tail)
    if (next.length - head - tail > 0) text.insert(head, next.slice(head, next.length - tail))
  })
}

/**
 * A note while it is being written. The canvas holds a note as one line, replaced whole, so the editor works on
 * a document of its own. `shared` is what the canvas says: a change arriving there is told apart from what was
 * typed here and not yet written, and merged into it.
 */
export class NoteText {
  readonly doc = new Y.Doc()
  readonly text = this.doc.getText()
  private readonly shared = new Y.Doc()

  constructor(start: string) {
    this.text.insert(0, start)
    this.settle()
  }

  private settle() { Y.applyUpdate(this.shared, Y.encodeStateAsUpdate(this.doc)) }

  get dirty() { return this.text.toString() !== this.shared.getText().toString() }

  /** What to put on the canvas now. */
  write() {
    this.settle()
    return this.text.toString()
  }

  /** The canvas's text changed, by someone else or by undo there. */
  arrive(next: string) {
    if (next === this.shared.getText().toString()) return
    setText(this.shared.getText(), next)
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(this.shared))
  }

  destroy() { this.doc.destroy(); this.shared.destroy() }
}
