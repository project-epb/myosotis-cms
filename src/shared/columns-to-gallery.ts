// Columns that only place pictures side by side, rewritten as a gallery (scripts/columns-to-gallery.ts).
import { parseMd, type Node } from './markdown'

const span = (n: Node) => { const p = n.position as { start: { offset: number }, end: { offset: number } }; return { from: p.start.offset, to: p.end.offset } }
const isImage = (n: Node): boolean => n.type === 'image' || (n.type === 'link' && !!n.children?.length && n.children.every(c => c.type === 'image'))
const isBlank = (n: Node) => n.type === 'break' || (n.type === 'text' && !String(n.value).trim())

/** The pictures of a column, top to bottom; null when it holds anything else or says more than its width. */
function pictures(column: Node): Node[] | null {
  if (column.type !== 'containerDirective' || column.name !== 'column') return null
  if (Object.keys(column.attributes ?? {}).some(k => k !== 'ratio')) return null
  const out: Node[] = []
  for (const p of column.children ?? []) {
    if (p.type !== 'paragraph') return null
    for (const n of p.children ?? []) {
      if (isImage(n)) out.push(n)
      else if (!isBlank(n)) return null
    }
  }
  return out
}

/**
 * Every `columns` with nothing but pictures in it, two or more, becomes a gallery: a line each as they were written,
 * left to right, then down, as many in a row as there were columns, empty ones too, so that they stay as wide. Not in lists and quotes, whose lines carry a prefix.
 */
export function columnsToGallery(md: string): { md: string, /** Pictures in each gallery made. */ galleries: number[] } {
  const edits: { from: number, to: number, perrow: number, images: string[] }[] = []
  const visit = (n: Node) => {
    if (n.type === 'listItem' || n.type === 'blockquote') return
    if (n.type === 'containerDirective' && n.name === 'columns' && !Object.keys(n.attributes ?? {}).length) {
      const columns = (n.children ?? []).map(pictures)
      if (columns.every(c => c !== null)) {
        const rows = Math.max(0, ...columns.map(c => c.length))
        const images = Array.from({ length: rows }, (_, y) => columns.flatMap(c => c[y] ?? [])).flat()
        if (images.length > 1) edits.push({ ...span(n), perrow: Math.min(8, columns.length), images: images.map(i => { const { from, to } = span(i); return md.slice(from, to).replace(/\s*\n\s*/g, ' ') }) })
        return
      }
    }
    n.children?.forEach(visit)
  }
  visit(parseMd(md))
  let out = md
  for (const e of [...edits].reverse()) out = `${out.slice(0, e.from)}:::gallery{perrow=${e.perrow}}\n${e.images.join('\n')}\n:::${out.slice(e.to)}`
  return { md: out, galleries: edits.map(e => e.images.length) }
}
