import { UNKNOWN_PAGE } from './mentions'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import { galleryPlaces, gallerySettings, imageAttrsAt, imageSettings } from './gallery'
import { fileIdOf } from './file-ref'
import { emojiUrl, type EmojiStyle } from './emoji-style'
import { cutOf, cutStyle, cutThumb } from './icon-cut'
import { THUMB_WIDTHS, iconProblem, isImageRef, refUrl, thumbShrinks, type Face, type ThumbWidth } from './model'

// Body syntax (see spec): CommonMark + GFM + directives + whitelisted raw HTML.
//   :page{#<id>} / :page[text]{#<id>}   page mention; [text](page:<id>) is accepted as the same thing
//   ::view{#<id>}                        embedded collection view
//   :::callout{type=note} … :::          callout container
//   ![alt](upload:<id>){width=40% align=right}   uploaded file, with its size and position
//   :::gallery{mode height perrow caption} … :::   pictures laid out together (shared/gallery.ts);  ::clear{side}
//   :span[text]{.c-red .bg-blue}         text colour / background (Notion palette)
//   :::toggle[summary]{heading=2} … :::  collapsible block, optionally a toggle heading
//   ::::columns / :::column{ratio=0.5}   side-by-side columns
//   ::::tabs / :::tab[title]             tab group (rendered stacked for now)
//   ::bookmark{url title description}    link card;  ::video{src}  ::embed{src}  ::toc
//   :emoji[name]{src}                    custom emoji image
//   ::notion{type id} / :notion[‣]{…}    Notion content without a Myosotis equivalent; data kept, shown as unsupported

export interface Node { type: string, children?: Node[], [key: string]: unknown }

function walk(node: Node, fn: (node: Node, parent: Node | null) => void, parent: Node | null = null) {
  fn(node, parent)
  if (node.children) for (const child of [...node.children]) walk(child, fn, node)
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

export function parseMd(md: string): Node {
  const tree = parser.runSync(parser.parse(md)) as unknown as Node
  walk(tree, node => readImageAttrs(node, md))
  return tree
}

/** The file a link or an image is of; null for one of anything else. */
const fileOf = (node: Node) => typeof node.url === 'string' ? fileIdOf(node.url) : null

const offset = (node: Node | undefined, end: 'start' | 'end') => (node?.position as Record<'start' | 'end', { offset?: number }> | undefined)?.[end].offset

/** Moves `{width=… align=…}` from the text after an image to its `attributes`; the image's position then spans both. */
function readImageAttrs(parent: Node, md: string) {
  parent.children?.forEach((node, i, list) => {
    if (node.type !== 'image' && node.type !== 'imageReference') return
    const next = list[i + 1], at = offset(node, 'end')
    if (next?.type !== 'text' || at === undefined || offset(next, 'start') !== at) return
    // From the source, not the text's value: there an escaped brace looks the same.
    const found = imageAttrsAt(md, at)
    if (!found) return
    const end = { ...(node.position as { end: { column: number, offset: number } }).end }
    end.column += found.raw.length
    end.offset += found.raw.length
    node.attributes = found.attributes
    node.position = { ...(node.position as object), end }
    next.value = String(next.value).slice(found.raw.length)
    next.position = { ...(next.position as object), start: end }
    if (!next.value) list.splice(i + 1, 1)
  })
}

function directiveId(node: Node): string | undefined {
  const attrs = (node.attributes ?? {}) as Record<string, string>
  return attrs.id || undefined
}


/** What a body points at: mentioned pages, files, embedded views, and included pages (::include). */
export function extractRefs(md: string | Node): { pages: string[], files: string[], views: string[], includes: string[] } {
  const pages = new Set<string>()
  const files = new Set<string>()
  const views = new Set<string>()
  const includes = new Set<string>()
  walk(typeof md === 'string' ? parseMd(md) : md, node => {
    if (node.type === 'leafDirective' && node.name === 'view') { const id = directiveId(node); if (id) views.add(id) }
    if ((node.type === 'leafDirective' || node.type === 'containerDirective' || node.type === 'textDirective') && node.name === 'include') { const id = directiveId(node); if (id) includes.add(id) }
    if (node.type === 'textDirective' && node.name === 'page') {
      const id = directiveId(node)
      if (id) pages.add(id)
    }
    if (node.type === 'link' && typeof node.url === 'string' && node.url.startsWith('page:')) pages.add(node.url.slice(5))
    const named = node.type === 'image' || node.type === 'link' ? [node.url] : node.type.endsWith('Directive') ? Object.values((node.attributes ?? {}) as Record<string, string>) : []
    for (const v of named) { const id = typeof v === 'string' ? fileIdOf(v) : null; if (id !== null) files.add(id) }
  })
  return { pages: [...pages], files: [...files], views: [...views], includes: [...includes] }
}

/** The uploaded pictures of a body, in order, each once. */
export function imageFiles(tree: Node): string[] {
  const found = new Set<string>()
  walk(tree, node => {
    const id = node.type === 'image' ? fileOf(node) : null
    if (id !== null) found.add(id)
  })
  return [...found]
}

/** The uploaded videos of a body, in order, each once. */
export function videoFiles(tree: Node): string[] {
  const found = new Set<string>()
  walk(tree, node => {
    const src = node.type === 'leafDirective' && node.name === 'video' ? ((node.attributes ?? {}) as Record<string, string>).src : null
    const id = typeof src === 'string' ? fileIdOf(src) : null
    if (id !== null) found.add(id)
  })
  return [...found]
}

/** How many different pictures a body has: uploaded files, however each is written, and addresses. */
export function imageCount(tree: Node): number {
  const found = new Set<unknown>()
  walk(tree, node => { if (node.type === 'image' && node.url) found.add(fileOf(node) ?? node.url) })
  return found.size
}

/**
 * Whether a picture can stand for its page: not an icon, nor a long screenshot or a strip. A long one with a face in it is
 * a comic, which is cropped around the face. An unknown size (null or 0) passes.
 */
export const canLead = (width: number | null | undefined, height: number | null | undefined, face?: Face | null) =>
  !width || !height || (Math.min(width, height) >= 200 && (Math.max(width, height) <= 3 * Math.min(width, height) || !!face?.length))

/**
 * What a page mention shows before its text: the page's own icon (an emoji, or an image URL already resolved),
 * else a generic glyph for its kind. Absent means no icon, which is what the CMS output uses.
 */
export type MentionIcon = { emoji: string } | { image: string } | { glyph: 'page' | 'page-empty' | 'collection' | 'component' | 'style' | 'canvas' | 'slides' }

/** Of its icon on screen, in px, at the usual text size. */
const MENTION_SIZE = 20

/** Same choice as the sidebar tree: the page's own icon, else a glyph for a collection, a page, or an empty page. */
export function mentionIconOf(p: { icon: string | null, kind: string, bodyLen: number, contentModel?: string }, file: (id: string, w: ThumbWidth) => string, style: EmojiStyle = 'system', origin = ''): MentionIcon {
  const { icon } = p, drawn = icon && emojiUrl(style, icon, origin)
  if (drawn) return { image: drawn }
  if (icon) return isImageRef(icon) ? { image: refUrl(icon, id => file(id, cutThumb(MENTION_SIZE, cutOf(icon)))) } : { emoji: icon }
  return { glyph: p.kind === 'collection' ? 'collection' : p.contentModel === 'tsx' ? 'component' : p.contentModel === 'css' ? 'style' : p.contentModel === 'canvas' ? 'canvas' : p.contentModel === 'slides' ? 'slides' : p.bodyLen ? 'page' : 'page-empty' }
}

function mentionIconHast(icon: MentionIcon) {
  const node = mentionIconNode(icon).data
  return { type: 'element', tagName: node.hName, properties: node.hProperties, children: node.hChildren }
}

function mentionIconNode(icon: MentionIcon) {
  const cut = 'image' in icon ? cutOf(icon.image) : null
  if ('image' in icon && cut) return { type: 'text', value: '', data: { hName: 'span', hProperties: { className: ['mention-icon', 'icon-cut'] }, hChildren: [{ type: 'element', tagName: 'img', properties: { src: icon.image, alt: '', style: cutStyle(cut) }, children: [] }] } }
  if ('image' in icon) return { type: 'text', value: '', data: { hName: 'img', hProperties: { className: ['mention-icon'], src: icon.image, alt: '' }, hChildren: [] } }
  if ('emoji' in icon) return { type: 'text', value: '', data: { hName: 'span', hProperties: { className: ['mention-icon'] }, hChildren: [{ type: 'text', value: icon.emoji }] } }
  return { type: 'text', value: '', data: { hName: 'span', hProperties: { className: ['mention-icon', `mention-glyph-${icon.glyph}`] }, hChildren: [] } }
}

export interface RenderResolver {
  /** A linkable page, `'hidden'` for one that exists but the reader may not see, or null when it is gone. */
  page(id: string): { title: string, href: string, icon?: MentionIcon } | 'hidden' | null
  /** URL of a file, or of its thumbnail at width `w`. */
  file(id: string, w?: ThumbWidth): string
  /** The stored size of an image or video, when known. With it body images get a srcset and their real size. */
  image?(id: string): { width: number, height: number, mime: string } | null
  /** URL of a video's cover, when it is known to have one. */
  poster?(id: string): string | null
  /** Say on the elements where they come from (`data-myo-at`, `data-myo-from`), for marking changes on screen. */
  track?: boolean
}

// Body column width (prose max-w-3xl); srcset picks 800 or 1600 for it by screen density.
const BODY_SIZES = '(max-width: 48rem) 100vw, 48rem'
const BODY_WIDTH = 768

/** The custom properties shared/gallery.ts hands to shared/images.css: all that `style` may hold. */
const STYLE = /^--[a-z]+:[\d.]+(?:px|%)?(?:;--[a-z]+:[\d.]+(?:px|%)?)*$/
const styleOf = (vars: Record<string, number | string>) => Object.entries(vars).map(([k, v]) => `--${k}:${v}`).join(';')

const schema = {
  ...defaultSchema,
  // CMS output links pages as myo:page/<id>; without this the sanitizer drops those hrefs entirely.
  protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), 'myo'], poster: defaultSchema.protocols?.src ?? [] },
  tagNames: [...(defaultSchema.tagNames ?? []), 'ruby', 'rt', 'rp', 'details', 'summary', 'kbd', 'sup', 'sub', 'aside', 'mark', 'u', 'video', 'audio', 'section'],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'className', 'dataMyoFrom', 'dataMyoAt'],
    // The default schema pins a's className to footnote values; replace it so mention classes survive.
    a: [...(defaultSchema.attributes?.a ?? []).filter(a => !(Array.isArray(a) && a[0] === 'className')), 'className', 'dataPageId'],
    div: [...(defaultSchema.attributes?.div ?? []), ['style', STYLE] as [string, RegExp], ['ariaHidden', 'true'] as [string, string], 'dataViewId', 'dataMyoComponent', 'dataProps', 'dataMyoSlot'],
    span: [...(defaultSchema.attributes?.span ?? []), 'dataMyoParam', 'dataMyoProp', 'dataDefault', 'dataMyoComponent', 'dataProps'],
    // Same footnote pinning as on a: section's className is limited to 'footnotes' by default.
    section: ['className'],
    // Pinned to 'sr-only' (footnote label) by default, which would drop the heading's md-h<n> class.
    h2: ['className'],
    // Pinned to task lists by default; `:::clicks` marks its items.
    li: ['className'],
    video: ['src', 'poster', 'width', 'height', 'controls', 'preload', 'playsInline'],
    audio: ['src', 'controls', 'preload'],
    code: [...(defaultSchema.attributes?.code ?? []), 'dataTitle'],
    img: [...(defaultSchema.attributes?.img ?? []), ['style', STYLE] as [string, RegExp], 'srcSet', 'sizes', 'width', 'height', 'loading', 'decoding', 'dataFull'],
  },
}

/** `{#id .a k="v"}` as written, for showing a directive as plain text. */
export function directiveAttrsText(attrs: Record<string, string>) {
  const parts = Object.entries(attrs).map(([k, v]) => k === 'id' ? '#' + v : k === 'class' ? v.split(/\s+/).map(c => '.' + c).join(' ') : `${k}="${v}"`)
  return parts.length ? '{' + parts.join(' ') + '}' : ''
}

/** Classes an author wrote on a directive (`{.card .wide}`), for style pages to select. */
const ownClasses = (node: Node) => String(((node.attributes ?? {}) as Record<string, string>).class ?? '').split(/\s+/).filter(Boolean)

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'list', 'listItem', 'code', 'table', 'tableRow', 'containerDirective', 'leafDirective', 'thematicBreak'])

/** Puts a block's place in the source, and the template instances a node came from (shared/include.ts), on its element. */
function trackNode(node: Node) {
  const from = node.from as string[] | undefined
  const { start, end } = (node.position ?? {}) as { start?: { offset?: number }, end?: { offset?: number } }
  const at = BLOCKS.has(node.type) && start?.offset !== undefined ? `${start.offset}-${end?.offset}` : undefined
  if (!from && !at) return
  const data = (node.data ?? {}) as { hName?: string, hProperties?: object }
  node.data = { ...data, ...(node.type === 'text' && !data.hName ? { hName: 'span' } : {}),
    hProperties: { ...data.hProperties, ...(from ? { dataMyoFrom: from.join(' ') } : {}), ...(at ? { dataMyoAt: at } : {}) } }
}

const isImage = (node: Node) => node.type === 'image' || node.type === 'imageReference'
const isBlank = (node: Node) => node.type === 'break' || (node.type === 'text' && !String(node.value).trim())
/** The image a node shows and nothing else: itself, or the only thing in a link. */
function pictureIn(node: Node): Node | null {
  if (isImage(node)) return node
  const [only, more] = node.type === 'link' || node.type === 'linkReference' ? (node.children ?? []).filter(c => !isBlank(c)) : []
  return only && !more && isImage(only) ? only : null
}
/** What an upload is named, which is no caption. */
const FILE_NAME = /\.(?:png|jpe?g|jfif|gif|webp|avif|heic|heif|tiff?|bmp|svg)$/i

const block = (className: string[], children: Node[], more: object = {}): Node =>
  ({ type: 'paragraph', data: { hName: 'div', hProperties: { className, ...more } }, children })

/** Hidden from screen readers: the picture's own description, which they read, says the same. */
const caption = (text: string) => block(['gallery-caption'], [{ type: 'emphasis', data: { hName: 'span' }, children: [{ type: 'text', value: text }] }], { ariaHidden: 'true' })

function galleryToHast(node: Node, resolver: RenderResolver) {
  const settings = gallerySettings((node.attributes ?? {}) as Record<string, string>)
  const found: { picture: Node, image: Node, from: unknown }[] = [], rest: Node[] = []
  for (const child of node.children ?? []) {
    if (child.type !== 'paragraph') { rest.push(child); continue }
    const others = (child.children ?? []).filter(c => {
      const image = pictureIn(c)
      if (image) found.push({ picture: c, image, from: child.from })
      return !image
    })
    if (!others.every(isBlank)) rest.push({ ...child, children: others })
  }
  const captions = found.map(({ image }) => { const alt = String(image.alt ?? '').trim(); return FILE_NAME.test(alt) ? '' : alt })
  const { places, vars } = galleryPlaces(settings, found.map(({ image }) => { const id = fileOf(image); return id === null ? null : resolver.image?.(id) ?? null }))
  node.data = { hName: 'div', hProperties: { className: ['gallery', `gallery-${settings.mode}`, ...ownClasses(node)], ...(Object.keys(vars).length ? { style: styleOf(vars) } : {}) } }
  node.children = [
    ...(settings.caption ? [block(['gallery-title'], [{ type: 'text', value: settings.caption }])] : []),
    ...(found.length ? [block(['gallery-items'], found.map(({ picture, image, from }, i) => {
      const { vars, loose, sizes } = places[i]
      delete image.attributes
      image.sizes = `(max-width: 40rem) ${Math.ceil(sizes[1])}vw, ${Math.ceil(sizes[0])}px`
      return { ...block(['gallery-item', ...(loose ? ['gallery-loose'] : [])], [picture, ...(captions[i] ? [caption(captions[i])] : [])], { style: styleOf(vars), ...(captions[i] ? { title: captions[i] } : {}) }),
        position: picture.position, ...(from ? { from } : {}) }
    }))] : []),
    ...rest,
  ]
}

function directivesToHast(resolver: RenderResolver) {
  return (tree: Node) => {
    // The page title is the document's only h1 (one h1 per page, for search engines). A body that uses "#"
    // renders every heading one level down ("#####" and "######" both end at h6); a body whose top level is
    // "##" or below renders as written. The look follows the written level (class md-h<n>), never the tag, so
    // "##" looks the same in either body: style headings by md-h<n>, not by h2/h3.
    let shift = 0
    walk(tree, node => { if (node.type === 'heading' && node.depth === 1) shift = 1 })
    walk(tree, node => {
      if (node.type === 'heading' && typeof node.depth === 'number') {
        node.data = { ...(node.data as object), hProperties: { className: [`md-h${node.depth}`] } }
        node.depth = Math.min(node.depth + shift, 6)
      }
      if (isImage(node) && node.attributes) {
        const { width, align } = imageSettings(node.attributes as Record<string, string>)
        const share = width?.endsWith('%')
        node.data = { hProperties: {
          className: [...(width ? ['img-sized'] : []), ...(share ? ['img-share'] : []), ...(align === 'center' ? [] : [`img-${align}`])],
          ...(width ? { style: styleOf({ width: share ? width : `${width}px` }) } : {}),
        } }
        if (width) node.sizes = share ? `(max-width: 40rem) 100vw, ${Math.ceil(parseFloat(width) / 100 * BODY_WIDTH)}px` : `${width}px`
      }
      const file = node.type === 'image' || node.type === 'link' ? fileOf(node) : null
      if (node.type === 'image' && file !== null) {
        const size = resolver.image?.(file)
        // A tier that would not shrink the image uses the original's URL, so one image has one URL (and the
        // lightbox reuses what is already loaded). Each srcset width is what that URL really returns; a wrong
        // descriptor makes the browser draw the image smaller than it is (prose sets width:auto, so the width
        // attribute does not override that). width/height only reserve space.
        const at = (w: ThumbWidth) => size && !thumbShrinks(size, w) ? resolver.file(file) : resolver.file(file, w)
        node.url = at(800)
        // An image given a place says how wide that is, and may take the smallest tier.
        const own = node.sizes as string | undefined
        const tiers = size?.width ? THUMB_WIDTHS.filter(w => own || w > 320) : []
        // Up to the first one that is the original.
        const whole = tiers.findIndex(w => !thumbShrinks(size!, w))
        if (whole >= 0) tiers.length = whole + 1
        const srcSet = tiers.length > 1 ? tiers.map(w => `${at(w)} ${Math.min(size!.width, w)}w`).join(', ') : undefined
        node.data = { hProperties: {
          ...(node.data as { hProperties?: object } | undefined)?.hProperties,
          loading: 'lazy', decoding: 'async', dataFull: resolver.file(file),
          ...(size?.width && size.height ? { width: size.width, height: size.height } : {}),
          ...(srcSet ? { srcSet, sizes: own ?? BODY_SIZES } : {}),
        } }
      }
      // [text](upload:<id>) downloads; [text](page:<id>) is the same as :page[text]{#<id>}.
      if (node.type === 'link' && file !== null) node.url = refUrl(node.url as string, id => resolver.file(id))
      if (node.type === 'link' && typeof node.url === 'string' && node.url.startsWith('page:')) {
        const id = node.url.slice(5)
        const resolved = resolver.page(id)
        if (resolved === 'hidden') {
          // Neither its title nor its id leaves: keep the written label, or a neutral placeholder.
          node.data = { hName: 'span', hProperties: { className: ['page-mention-hidden'] } }
          if (!node.children?.length) node.children = [{ type: 'text', value: UNKNOWN_PAGE }]
          return
        }
        const target = resolved
        node.url = target ? target.href : '#'
        node.data = { hProperties: { className: target ? ['page-mention'] : ['page-mention', 'red-link'], dataPageId: id } }
        if (!node.children?.length) node.children = [{ type: 'text', value: target ? (target.title || '未命名') : UNKNOWN_PAGE }]
        if (target?.icon) node.children = [mentionIconNode(target.icon), ...node.children]
      }
      if (node.type === 'textDirective' && node.name === 'page') {
        const id = directiveId(node) ?? ''
        const resolved = resolver.page(id)
        if (resolved === 'hidden') {
          node.data = { hName: 'span', hProperties: { className: ['page-mention-hidden'] }, ...(node.children?.length ? {} : { hChildren: [{ type: 'text', value: UNKNOWN_PAGE }] }) }
          return
        }
        const target = resolved
        const label = node.children?.length ? null : target ? target.title || '未命名' : UNKNOWN_PAGE
        if (target?.icon && label === null) node.children = [mentionIconNode(target.icon), ...(node.children ?? [])]
        node.data = {
          hName: 'a',
          hProperties: {
            href: target ? target.href : '#',
            className: target ? ['page-mention'] : ['page-mention', 'red-link'],
            dataPageId: id,
          },
          ...(label !== null ? { hChildren: [
            ...(target?.icon ? [mentionIconHast(target.icon)] : []),
            { type: 'text', value: label },
          ] } : {}),
        }
      } else if ((node.type === 'containerDirective' || node.type === 'textDirective') && node.name === 'component') {
        // An embedded TSX page (see shared/include.ts); a span when inline. The slot renders inside as the content
        // shown until the component mounts, and is what the component receives as children.
        const a = (node.attributes ?? {}) as Record<string, string>
        node.data = { hName: node.type === 'textDirective' ? 'span' : 'div', hProperties: { className: ['myo-component'], dataMyoComponent: a.id ?? '', dataProps: a.props ?? '{}' } }
      } else if (node.type === 'leafDirective' && node.name === 'view') {
        node.data = { hName: 'div', hProperties: { className: ['view-embed'], dataViewId: directiveId(node) ?? '' }, hChildren: [] }
      } else if (node.type === 'containerDirective' && node.name === 'callout') {
        const attrs = (node.attributes ?? {}) as Record<string, string>
        const color = /^[a-z]+(_background)?$/.test(attrs.color ?? '') ? attrs.color.replace('_background', '') : ''
        // Same rule as page icons; a bad value (e.g. a combining-mark bomb) is simply not shown.
        const iconRef = attrs.icon && !iconProblem(attrs.icon) ? attrs.icon : ''
        node.data = { hName: 'aside', hProperties: { className: ['callout', `callout-${attrs.type || 'note'}`, ...(color && color !== 'default' ? [`callout-${color}`] : []), ...(iconRef ? ['callout-with-icon'] : []), ...ownClasses(node)] } }
        if (iconRef) {
          const icon = isImageRef(iconRef)
            ? { type: 'paragraph', data: { hName: 'img', hProperties: { className: ['callout-icon', 'callout-icon-img'], src: refUrl(iconRef, id => resolver.file(id, 320)), alt: '' }, hChildren: [] }, children: [] }
            : { type: 'paragraph', data: { hName: 'span', hProperties: { className: ['callout-icon'] } }, children: [{ type: 'text', value: iconRef }] }
          // Icon in its own column, the body beside it (like a MediaWiki mbox): the body is wrapped so it stays one column.
          node.children = [icon, { type: 'blockquote', data: { hName: 'div', hProperties: { className: ['callout-body'] } }, children: node.children ?? [] }]
        }
      } else if (node.type === 'textDirective' && node.name === 'span') {
        node.data = { hName: 'span', hProperties: { className: ownClasses(node) } }
      } else if (node.type === 'containerDirective' && node.name === 'div') {
        node.data = { hName: 'div', hProperties: { className: ownClasses(node) } }
      } else if (node.type === 'containerDirective' && node.name === 'click') {
        // Steps of a slide (shared/slide-show.ts); anywhere else just their content.
        node.data = { hName: 'div', hProperties: { className: ['click', ...ownClasses(node)] } }
      } else if (node.type === 'containerDirective' && node.name === 'clicks') {
        node.data = { hName: 'div', hProperties: { className: ownClasses(node) } }
        node.children = (node.children ?? []).map(c => {
          if (c.type !== 'list') return { type: 'containerDirective', name: 'click', attributes: {}, children: [c] }
          for (const item of c.children ?? []) item.data = { ...(item.data as object), hProperties: { className: typeof item.checked === 'boolean' ? ['task-list-item', 'click'] : ['click'] } }
          return c
        })
      } else if (node.type === 'containerDirective' && node.name === 'toggle') {
        const attrs = (node.attributes ?? {}) as Record<string, string>
        const kids = node.children ?? []
        const label = kids[0]?.data && (kids[0].data as Record<string, unknown>).directiveLabel ? kids.shift() : null
        const heading = Number(attrs.heading)
        node.data = { hName: 'details', hProperties: { className: ['toggle', ...ownClasses(node)] } }
        node.children = [
          { type: 'paragraph', data: { hName: 'summary', hProperties: { className: heading >= 1 && heading <= 4 ? [`toggle-h${heading}`] : [] } }, children: label?.children ?? [] },
          ...kids,
        ]
      } else if (node.type === 'containerDirective' && node.name === 'gallery') {
        galleryToHast(node, resolver)
      } else if (node.type === 'leafDirective' && node.name === 'clear') {
        const side = String(((node.attributes ?? {}) as Record<string, string>).side ?? '').trim().toLowerCase()
        node.data = { hName: 'div', hProperties: { className: [side === 'left' || side === 'right' ? `img-clear-${side}` : 'img-clear'] }, hChildren: [] }
      } else if (node.type === 'containerDirective' && node.name === 'columns') {
        node.data = { hName: 'div', hProperties: { className: ['columns', ...ownClasses(node)] } }
      } else if (node.type === 'containerDirective' && node.name === 'column') {
        // Ratios become flex-grow classes (fr-1 … fr-20); style attributes stay out of the sanitizer.
        const ratio = Number(((node.attributes ?? {}) as Record<string, string>).ratio)
        const fr = ratio > 0 ? Math.min(20, Math.max(1, Math.round(ratio * 20))) : 0
        node.data = { hName: 'div', hProperties: { className: ['column', ...(fr ? [`fr-${fr}`] : []), ...ownClasses(node)] } }
      } else if (node.type === 'containerDirective' && node.name === 'tabs') {
        node.data = { hName: 'div', hProperties: { className: ['tabs', ...ownClasses(node)] } }
      } else if (node.type === 'containerDirective' && node.name === 'tab') {
        const kids = node.children ?? []
        const label = kids[0]?.data && (kids[0].data as Record<string, unknown>).directiveLabel ? kids.shift() : null
        node.data = { hName: 'section', hProperties: { className: ['tab'] } }
        node.children = [{ type: 'paragraph', data: { hName: 'div', hProperties: { className: ['tab-title'] } }, children: label?.children ?? [] }, ...kids]
      } else if (node.type === 'containerDirective' && node.name === 'table') {
        const rowHeader = ((node.attributes ?? {}) as Record<string, string>)['row-header'] === 'true'
        node.data = { hName: 'div', hProperties: { className: ['table-wrap', ...(rowHeader ? ['row-header'] : []), ...ownClasses(node)] } }
      } else if (node.type === 'leafDirective' && node.name === 'bookmark') {
        const a = (node.attributes ?? {}) as Record<string, string>
        let host = ''
        try { host = new URL(a.url ?? '').host } catch { /* not a URL */ }
        node.data = {
          hName: 'a', hProperties: { className: ['bookmark'], href: a.url ?? '#' },
          hChildren: [
            { type: 'element', tagName: 'span', properties: { className: ['bookmark-title'] }, children: [{ type: 'text', value: a.title || a.url || '' }] },
            ...(a.description ? [{ type: 'element', tagName: 'span', properties: { className: ['bookmark-desc'] }, children: [{ type: 'text', value: a.description }] }] : []),
            { type: 'element', tagName: 'span', properties: { className: ['bookmark-host'] }, children: [{ type: 'text', value: host }] },
          ],
        }
      } else if (node.type === 'leafDirective' && (node.name === 'video' || node.name === 'audio')) {
        const src = String(((node.attributes ?? {}) as Record<string, string>).src ?? '')
        const url = refUrl(src, id => resolver.file(id)), id = node.name === 'video' ? fileIdOf(src) : null
        const poster = id === null || url.includes('#') ? null : resolver.poster?.(id), size = poster ? resolver.image?.(id!) : null
        // iOS Safari paints nothing until play with preload=metadata; a start fragment makes it draw that frame as the cover.
        // Not with a cover: going to the fragment takes the cover away.
        const media = node.name === 'video' && !poster && !url.includes('#') ? `${url}#t=0.001` : url
        node.data = { hName: node.name, hProperties: {
          src: media, controls: true, preload: 'metadata',
          ...(node.name === 'video' ? { playsInline: true } : {}), ...(poster ? { poster } : {}),
          ...(size?.width && size.height ? { width: size.width, height: size.height } : {}),
        }, hChildren: [] }
      } else if (node.type === 'leafDirective' && node.name === 'embed') {
        const src = String(((node.attributes ?? {}) as Record<string, string>).src ?? '')
        node.data = { hName: 'a', hProperties: { className: ['bookmark'], href: src }, hChildren: [{ type: 'element', tagName: 'span', properties: { className: ['bookmark-title'] }, children: [{ type: 'text', value: '嵌入内容（暂不支持预览）' }] }, { type: 'element', tagName: 'span', properties: { className: ['bookmark-host'] }, children: [{ type: 'text', value: src }] }] }
      } else if (node.type === 'textDirective' && node.name === 'emoji') {
        const src = String(((node.attributes ?? {}) as Record<string, string>).src ?? '')
        const name = (node.children ?? []).map(c => (c as { value?: string }).value ?? '').join('')
        node.data = { hName: 'img', hProperties: { className: ['emoji'], src: refUrl(src, id => resolver.file(id, 320)), alt: `:${name}:`, title: name }, hChildren: [] }
      } else if (node.type === 'textDirective' && node.name === 'notion') {
        const type = String(((node.attributes ?? {}) as Record<string, string>).type ?? '')
        node.data = { hName: 'span', hProperties: { className: ['unsupported-inline'], title: `暂不支持的 Notion 内容（${type}）` }, hChildren: [{ type: 'text', value: '‣' }] }
      } else if (node.type === 'leafDirective' && (node.name === 'notion' || node.name === 'toc')) {
        const type = node.name === 'toc' ? 'table_of_contents' : String(((node.attributes ?? {}) as Record<string, string>).type ?? '')
        node.data = { hName: 'div', hProperties: { className: ['unsupported'] }, hChildren: [{ type: 'text', value: `暂不支持的 Notion 内容（${type}）` }] }
      } else if (node.type === 'code' && typeof node.meta === 'string') {
        const title = /title="((?:[^"\\]|\\.)*)"/.exec(node.meta)?.[1]
        if (title) node.data = { hProperties: { dataTitle: title.replace(/\\(.)/g, '$1') } }
      } else if (node.type === 'textDirective') {
        // Unknown inline directive: almost always ordinary text ("10:30", "a:b"). Show it as written; an empty
        // span would swallow the colon and the word after it.
        node.data = { hName: 'span', hProperties: { className: ['directive-unknown'] } }
        node.children = [{ type: 'text', value: ':' + node.name + (node.children?.length ? '[' : '') }, ...(node.children ?? []),
          { type: 'text', value: (node.children?.length ? ']' : '') + directiveAttrsText((node.attributes ?? {}) as Record<string, string>) }]
      } else if (node.type === 'leafDirective' || node.type === 'containerDirective') {
        // Unknown directive: keep it visible instead of silently dropping text.
        const name = node.name as string
        node.data = { hName: 'div', hProperties: { className: ['directive-unknown'], title: name } }
      }
    })
    if (resolver.track) walk(tree, trackNode)
  }
}

// The sanitizer prefixes every id with `user-content-`, so footnotes are generated unprefixed (remark-rehype's own
// prefix would be doubled) and their in-page links get the prefix afterwards. Without this the links miss their targets.
const SANITIZE_PREFIX = 'user-content-'
function footnoteLinks() {
  return (tree: Node) => walk(tree, node => {
    const p = node.properties as Record<string, unknown> | undefined
    if (node.type !== 'element' || node.tagName !== 'a' || !p) return
    if ((p.dataFootnoteRef !== undefined || p.dataFootnoteBackref !== undefined) && typeof p.href === 'string' && p.href.startsWith('#'))
      p.href = '#' + SANITIZE_PREFIX + p.href.slice(1)
  })
}

/** Render a body, or a tree already parsed (and expanded, see shared/include.ts). */
export function renderHtml(md: string | Node, resolver: RenderResolver): string {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(() => directivesToHast(resolver))
    .use(remarkRehype, {
      allowDangerousHtml: true, clobberPrefix: '',
      footnoteLabel: '注释', footnoteBackLabel: (i: number, re: number) => `返回正文第 ${i + 1} 处${re > 1 ? `（第 ${re} 次引用）` : ''}`,
    })
    .use(rehypeRaw)
    .use(rehypeSanitize, { ...schema, clobberPrefix: SANITIZE_PREFIX })
    .use(footnoteLinks)
    .use(rehypeStringify)
  return processor.stringify(processor.runSync((typeof md === 'string' ? parseMd(md) : structuredClone(md)) as never) as never)
}
