// Galleries and images as written, for the editor: finds them in a body, and rewrites one without touching what the
// writer put there besides. Structure comes from the renderer's parser, as for includes (shared/include-form.ts).
import { UPLOAD, fileIdOf } from './file-ref'
import { formatImageSettings, gallerySettings, imageAttrsAt, imageSettings, AUTOPLAY, GALLERY_HEIGHT, type GalleryMode, type GallerySettings, type ImageSettings } from './gallery'
import { quote } from './include'
import { editorContainers, rewriteInclude, widenAround, type Container, type Range, type Rewrite } from './include-form'
import { parseMd, type Node } from './markdown'

const HEAD_RE = /:{3,}gallery(?:\[[^\]\n]*\])?(?:\{[^}\n]*\})?(?=[^\S\n]*(?:\n|$))/y

export interface Gallery extends Container { /** Its opening line, from the colons to the end of the attributes. */ head: Range, settings: GallerySettings }

/** A closed gallery whose opening line is whole; null for one with more on that line than can be read here. */
export function asGallery(doc: string, c: Container): Gallery | null {
  if (c.name !== 'gallery') return null
  HEAD_RE.lastIndex = c.open.from
  const m = HEAD_RE.exec(doc)
  return m && { ...c, head: { from: m.index, to: m.index + m[0].length }, settings: gallerySettings(c.attributes) }
}
export const galleries = (doc: string) => editorContainers(doc).flatMap(c => asGallery(doc, c) ?? [])

// ---- a gallery's opening line ----

const TOKEN_RE = /[^\s"'=]+(?:=(?:"[^"]*"|'[^']*'|[^\s"']*))?/g
/** The attributes that say a setting, its own name first. */
const NAMES = { mode: ['mode'], height: ['height', 'heights'], perrow: ['perrow'], autoplay: ['autoplay'], caption: ['caption'] }

/** The opening line with these settings; defaults are left out, everything else the writer put there stays as it is. */
export function rewriteGalleryHead(head: string, next: GallerySettings): string {
  const brace = head.indexOf('{', head.lastIndexOf(']') + 1)
  const before = brace < 0 ? head : head.slice(0, brace)
  const tokens = brace < 0 ? [] : head.slice(brace + 1, -1).match(TOKEN_RE) ?? []
  const nameOf = (token: string) => /^[^=#.][^=]*/.exec(token)?.[0].toLowerCase() ?? ''
  const cur = gallerySettings(Object.fromEntries(tokens.filter(t => nameOf(t)).map(t => [nameOf(t), t.slice(nameOf(t).length + 1).replace(/^(["'])([^]*)\1$/, '$2')])))
  // A value holding a character reference reads differently here than it does parsed; written again it says the same.
  const values: Record<keyof typeof NAMES, string> = {
    mode: next.mode === 'packed' ? '' : `mode=${next.mode}`,
    height: next.height === GALLERY_HEIGHT ? '' : `height=${next.height}`,
    perrow: next.perrow ? `perrow=${next.perrow}` : '',
    autoplay: next.autoplay === AUTOPLAY ? 'autoplay' : next.autoplay ? `autoplay=${next.autoplay}` : '',
    caption: next.caption ? `caption=${quote(next.caption)}` : '',
  }
  const out = [...tokens]
  for (const key of Object.keys(NAMES) as (keyof typeof NAMES)[]) {
    if (cur[key] === next[key]) continue
    const at = out.findIndex(t => NAMES[key].includes(nameOf(t)))
    if (at < 0) { if (values[key]) out.push(values[key]); continue }
    out[at] = values[key]
    for (let i = at + 1; i < out.length; i++) if (NAMES[key].includes(nameOf(out[i]))) out[i] = ''
  }
  const attrs = out.filter(Boolean).join(' ')
  return attrs ? `${before}{${attrs}}` : before
}

/** Takes the gallery apart: its pictures stay. */
export const unwrapGallery = (doc: string, g: Gallery): Rewrite | null =>
  rewriteInclude(doc, g.head, { colons: ':::', ref: '', props: {}, label: null }, null)

/** The gallery with its pictures, and the blank lines it leaves behind. */
export function galleryRange(doc: string, g: Gallery): Range {
  const alone = g.open.from === 0 || doc.slice(0, g.open.from).endsWith('\n\n')
  return { from: g.open.from, to: g.close.to + (alone ? /^\n{0,2}/.exec(doc.slice(g.close.to))![0].length : 0) }
}

// ---- putting files in ----

const lineStart = (doc: string, at: number) => doc.lastIndexOf('\n', at - 1) + 1
const lineEnd = (doc: string, at: number) => { const i = doc.indexOf('\n', at); return i < 0 ? doc.length : i }

/**
 * Where files dropped at `at` go, when that is not simply there: in the gallery it is in, a line each, or, for several
 * images, in a new one. Null otherwise.
 */
export function placeFiles(doc: string, at: Range, files: { md: string, image: boolean }[]): Rewrite | null {
  const images = files.filter(f => f.image)
  const g = images.length ? galleries(doc).filter(g => at.from >= g.open.from && at.from <= lineStart(doc, g.close.from)).at(-1) : null
  if (g) {
    const start = lineStart(doc, g.open.from), pad = doc.slice(start, g.open.from).replace(/[^>\s]/g, ' ')
    const rows = files.map(f => f.md).join(`\n${pad}`)
    let { from, to } = at
    const opening = from <= lineEnd(doc, g.open.from)
    const before = () => doc.slice(lineStart(doc, from), from)
    // Not into the middle of a line, nor onto the opening one.
    if (opening || (from === to && /[^>\s]/.test(before()))) from = to = lineEnd(doc, from)
    to = Math.min(to, Math.max(from, lineStart(doc, g.close.from)))
    const lead = opening || /[^>\s]/.test(before()) ? `\n${pad}` : before() ? '' : pad
    const trail = /^[^\n]*[^>\s\n]/.test(doc.slice(to)) || (to > at.from && doc[to - 1] === '\n') ? `\n${pad && to === lineStart(doc, to) ? '' : pad}` : ''
    return { changes: [{ from, to, insert: lead + rows + trail }], cursor: from + lead.length + rows.length }
  }
  if (images.length < 2) return null
  const others = files.filter(f => !f.image).map(f => f.md)
  const text = [`:::gallery\n${images.map(f => f.md).join('\n')}\n:::`, ...(others.length ? [others.join('\n')] : [])].join('\n\n')
  return onItsOwn(doc, at, text, text.length)
}

/** An empty gallery, with the cursor where its pictures go. */
export const emptyGallery = (doc: string, at: Range): Rewrite => onItsOwn(doc, at, ':::gallery\n\n:::', ':::gallery\n'.length)

/** `text`, a gallery first, as blocks of their own, with room for it in the containers around. */
function onItsOwn(doc: string, at: Range, text: string, cursor: number): Rewrite {
  const before = doc.slice(0, at.from), after = doc.slice(at.to)
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const wider = widenAround(doc, at.from, 3)
  return {
    changes: [...wider, { ...at, insert: lead + text + trail }].sort((a, b) => a.from - b.from),
    cursor: at.from + wider.reduce((n, c) => c.from < at.from ? n + c.insert.length - (c.to - c.from) : n, 0) + lead.length + cursor,
  }
}

// ---- one image ----

/** An uploaded image as written, on one line: its description, where an escaped bracket does not end it, and its id. */
export const FILE_IMAGE_RE = new RegExp(String.raw`!\[((?:\\.|[^\]\\\n])*)\]\(${UPLOAD}([^)\s.]+)[^)\s]*(?:[^\S\n]+(?:"[^"\n]*"|'[^'\n]*'))?[^\S\n]*\)`, 'g')

export interface WrittenImage extends ImageSettings { /** With its `{width=… align=…}`. */ range: Range, id: string, alt: string }

/** The image written at `from`; null when it is not one there (in code, for one). */
export function imageAt(doc: string, from: number): WrittenImage | null {
  let hit: Node | undefined
  const visit = (n: Node) => {
    if (n.type === 'image' && (n.position as { start: { offset: number } }).start.offset === from) hit = n
    else if (!hit) n.children?.forEach(visit)
  }
  visit(parseMd(doc))
  const id = fileIdOf(String(hit?.url ?? ''))
  if (!hit || id === null) return null
  return {
    range: { from, to: (hit.position as { end: { offset: number } }).end.offset }, id, alt: String(hit.alt ?? ''),
    ...imageSettings((hit.attributes ?? {}) as Record<string, string>),
  }
}

/** A description as it is written: only what would read as something else is escaped. */
function altText(alt: string) {
  const text = alt.replace(/\s+/g, ' ').trim()
  const read = (s: string) => (parseMd(`![${s}](${UPLOAD}X)`).children?.[0]?.children ?? [])
  const plain = text.replace(/[\\[\]]/g, '\\$&'), [only, more] = read(plain)
  return only?.type === 'image' && !more && only.alt === text ? plain : text.replace(/[\\[\]*_`<&~:!]/g, '\\$&')
}

/** `source`, one image as written, with these settings; what is not said to change stays as it is. */
export function rewriteImage(source: string, cur: WrittenImage, next: ImageSettings & { alt: string }): string {
  const brace = source.endsWith('}') ? source.lastIndexOf('{') : source.length
  const own = brace < source.length && imageAttrsAt(source, brace) ? source.slice(brace) : ''
  let image = own ? source.slice(0, brace) : source
  if (next.alt.trim() !== cur.alt.trim()) image = image.replace(/^!\[(?:\\.|[^\]\\])*\]/, () => `![${altText(next.alt)}]`)
  return image + (next.width === cur.width && next.align === cur.align ? own : formatImageSettings(next))
}

export const MODE_NAMES: Record<GalleryMode, string> = { packed: '平铺', waterfall: '瀑布流', traditional: '网格', slideshow: '幻灯片', strip: '横向滚动' }
