import { MENTION_RE } from './mentions'

// The relation graph (specs: 2026-12-26-relation-graph, 2026-12-28-collection-graph): what the server answers, and how a
// relation gets its name.

/** What it takes to show and name a page. */
export interface GraphPage { id: string, title: string, kind: 'page' | 'collection', icon: string | null, bodyLen: number, contentModel: string }

export interface GraphNode extends GraphPage {
  /** Links between it and the centre, whichever way they point; the centre is 0. In a collection's graph, which has no centre, 1 for a member and 2 for a page outside. */
  depth: number
  /** The collection it is a member of, when the reader may see that. */
  collection: { id: string, title: string } | null
}

/** Two pages with any link between them; each pair appears once. */
export interface GraphEdge {
  from: string, to: string
  /** What `from` calls `to` (「哥哥」), and what `to` calls `from`. */
  labels: string[], back: string[]
  /** The ends that the property the graph was asked `by` points at; absent on every other line. */
  above?: ('from' | 'to')[]
}

export interface PageGraph {
  nodes: GraphNode[], edges: GraphEdge[]
  /** The reader may see more pages than were taken. */
  truncated: boolean
  /** Set when the graph is of a collection: its members and the lines between them. */
  collection?: {
    title: string
    /** Members without a line. `pages` stops at UNLINKED_MAX. */
    unlinked: { total: number, pages: GraphPage[] }
    /** The relation properties that point at the collection itself, by which its members can stand in layers. */
    properties: { id: string, name: string }[]
    /** The one of them that alone decided what is linked, if one was asked for. */
    by: string | null
    /** Asked for only when there is nothing to draw: whether members are linked to pages outside. */
    outside: boolean
  }
}
export const UNLINKED_MAX = 1000

// Links with their words, unlike in refs.ts: the words must not be read as part of a name.
const MENTION = new RegExp(`${MENTION_RE.source}|\\[(?:\\\\.|\\[[^\\[\\]\\n]*\\]|[^\\\\\\[\\]\\n])*\\]\\(page:([^)\\s]+)\\)`, 'g')
/** Where a name stops applying to the pages after it. */
const BREAK = /[\n；;。]/
/** Ends a name without ending the segment, so 「丈夫：-，子女：A，B」 names A and B 「子女」. */
const COMMA = /[，,]/
/** Not part of a name at its edges: list marks and numbers, joiners, emphasis, the full stop before it. */
const TRIM = /^(?:[\s、/／|·•>*_~`+.-]|\d+[.、)）])+|[\s*_~`]+$/g
const OPEN = '（(【[「『', CLOSE = '）)】]」』'

/** Other markup in the text as the words a reader sees, so its colons and brackets do not count. */
const plain = (s: string) => s
  .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, '$1').replace(/:[a-z]+\[([^\]\n]*)\](?:\{[^}\n]*\})?/g, '$1').replace(/:[a-z]+\{[^}\n]*\}/g, '')
  // Markup around a mention is cut in two there: its head stands before, its end after.
  .replace(/:[a-z]+\[/g, '').replace(/\]\{[^}\n]*\}/g, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>\n]*>/gi, '')
  .replace(/https?:\/\/\S+/g, '')

/**
 * What a name is without brackets that are not its own: 「家人（哥哥」 is 哥哥, and so is 「（长子）哥哥」 right after a
 * page, where the brackets are a remark on that page.
 */
function unbracketed(name: string, afterPage: boolean): string {
  const open: number[] = []
  let start = 0
  for (let i = 0; i < name.length; i++) {
    if (OPEN.includes(name[i])) open.push(i)
    else if (CLOSE.includes(name[i])) {
      const from = open.pop(), remark = afterPage && from === 0 && name.slice(i + 1).trim()
      if (from === undefined || remark) start = i + 1
    }
  }
  return name.slice(open.length ? open.at(-1)! + 1 : start)
}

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
    if (pieces.length > 1) {
      const words = pieces.at(-2)!.split(COMMA)
      const afterPage = end > 0 && parts.length === 1 && pieces.length === 2 && words.length === 1
      name = unbracketed(words.at(-1)!.trim(), afterPage).replace(TRIM, '') || null
    }
    out.push({ id: m[2] ?? m[3], name })
    end = m.index + m[0].length
  }
  return out
}
