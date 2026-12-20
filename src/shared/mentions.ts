// Page mentions inside plain-text property values: the body's tokens, `:page{#<id>}` (shows the target's
// title) and `:page[label]{#<id>}` (shows the label). Same grammar as src/shared/markdown.ts.

const MENTIONS = /:page(?:\[([^\]\n]*)\])?\{#([^}\s]+)\}/g

export type TextSegment = { text: string } | { id: string, /** written label; empty means the title */ label: string }

/** A text value cut into plain runs and mentions, in order. */
export function splitMentions(text: string): TextSegment[] {
  const out: TextSegment[] = []
  let at = 0
  for (const m of text.matchAll(MENTIONS)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ id: m[2], label: m[1] ?? '' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}

/** Page ids a text value mentions. */
export const mentionedIds = (text: string) => [...text.matchAll(MENTIONS)].map(m => m[2])
