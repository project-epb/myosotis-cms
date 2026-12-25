// Page mentions, as written in bodies and in plain-text property values: `:page{#<id>}` (shows the target's title)
// and `:page[label]{#<id>}` (shows the label). Same grammar as src/shared/markdown.ts. A label backslash-escapes
// `\`, `[` and `]` (the directive label is markdown), which is how the editor's mention menu writes them.

export const MENTION_RE = /:page(?:\[((?:\\.|[^\\\]\n])*)\])?\{#([^}\s]+)\}/g
export const unescapeLabel = (s: string) => s.replace(/\\(.)/g, '$1')
export const escapeLabel = (s: string) => s.replace(/[\\[\]]/g, '\\$&')

export type TextSegment = { text: string } | { id: string, /** written label, unescaped; empty means the title */ label: string }

/** A text value cut into plain runs and mentions, in order. */
export function splitMentions(text: string): TextSegment[] {
  const out: TextSegment[] = []
  let at = 0
  for (const m of text.matchAll(MENTION_RE)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ id: m[2], label: m[1] ? unescapeLabel(m[1]) : '' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}

/** Stands for a page the reader may not see: neither its title nor its id is told. */
export const UNKNOWN_PAGE = '未知页面'

/** A text value with its mentions as plain words: the label, or the page's title (undefined when it may not be read). */
export const plainMentions = (text: string, titleOf: (id: string) => string | undefined) =>
  splitMentions(text).map(s => 'text' in s ? s.text : s.label || (titleOf(s.id) ?? UNKNOWN_PAGE) || '未命名').join('')

/** Page ids a text value mentions. */
export const mentionedIds = (text: string) => [...text.matchAll(MENTION_RE)].map(m => m[2])
