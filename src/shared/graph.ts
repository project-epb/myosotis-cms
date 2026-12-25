// The relation graph (spec: 2026-12-26-relation-graph): what the server answers, and how a relation gets its name.

export interface GraphNode {
  id: string, title: string, kind: 'page' | 'collection', icon: string | null, bodyLen: number, contentModel: string
  /** Links between it and the centre, whichever way they point; the centre is 0. */
  depth: number
  /** The collection it is a member of, when the reader may see that. */
  collection: { id: string, title: string } | null
}

/** Two pages with any link between them; each pair appears once. */
export interface GraphEdge {
  from: string, to: string
  /** What `from` calls `to` (「哥哥」), and what `to` calls `from`. */
  labels: string[], back: string[]
}

export interface PageGraph { nodes: GraphNode[], edges: GraphEdge[], /** The reader may see more pages than were taken. */ truncated: boolean }

// Whole mentions, unlike MENTION_RE in refs.ts: the words of a link must not be read as part of a name.
const MENTION = /:page(?:\[[^\]\n]*\])?\{#([^}\s]+)\}|\[[^\]\n]*\]\(page:([^)\s]+)\)/g
/** Where a name stops applying to the pages after it. */
const BREAK = /[\n；;。]/
/** Ends a name without ending the segment, so 「丈夫：-，子女：A，B」 names A and B 「子女」. */
const COMMA = /[，,]/
/** Not part of a name at its edges: list marks, joiners, emphasis. */
const TRIM = /^[\s、/|·•>*_~`+-]+|[\s*_~`]+$/g

/** Other markup in the text as the words a reader sees, so its colons and brackets do not count. */
const plain = (s: string) => s
  .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, '$1').replace(/:[a-z]+\[([^\]\n]*)\](?:\{[^}\n]*\})?/g, '$1').replace(/:[a-z]+\{[^}\n]*\}/g, '')
  .replace(/https?:\/\/\S+/g, '')

/**
 * The pages a text property mentions, each with the words before the colon that leads to it in the same segment
 * (「丈夫：-；子女：A、B」: 子女 for both), or null when there are none.
 */
export function relationNames(text: string): { id: string, name: string | null }[] {
  const out: { id: string, name: string | null }[] = []
  let name: string | null = null, end = 0
  for (const m of text.matchAll(MENTION)) {
    const parts = plain(text.slice(end, m.index)).split(BREAK)
    if (parts.length > 1) name = null
    const pieces = parts.at(-1)!.split(/[：:]/)
    // Without a colon of its own a page keeps the name of the ones before it. What follows the last colon is no name.
    if (pieces.length > 1) name = pieces.at(-2)!.split(COMMA).at(-1)!.replace(TRIM, '') || null
    out.push({ id: m[1] ?? m[2], name })
    end = m.index + m[0].length
  }
  return out
}
