import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkDirective from 'remark-directive'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'

// Body syntax (see spec): CommonMark + GFM + directives + whitelisted raw HTML.
//   :page{#<id>} / :page[text]{#<id>}   page mention
//   ::view{#<id>}                        embedded collection view
//   :::callout{type=note} … :::          callout container
//   ![alt](file:<id>)                    uploaded file

interface Node { type: string, children?: Node[], [key: string]: unknown }

function walk(node: Node, fn: (node: Node, parent: Node | null) => void, parent: Node | null = null) {
  fn(node, parent)
  if (node.children) for (const child of [...node.children]) walk(child, fn, node)
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkDirective)

export function parseMd(md: string): Node {
  return parser.runSync(parser.parse(md)) as unknown as Node
}

function directiveId(node: Node): string | undefined {
  const attrs = (node.attributes ?? {}) as Record<string, string>
  return attrs.id || undefined
}

export function extractRefs(md: string): { pages: string[], files: string[] } {
  const pages = new Set<string>()
  const files = new Set<string>()
  walk(parseMd(md), node => {
    if (node.type === 'textDirective' && node.name === 'page') {
      const id = directiveId(node)
      if (id) pages.add(id)
    }
    if (node.type === 'image' && typeof node.url === 'string' && node.url.startsWith('file:')) {
      files.add(node.url.slice(5))
    }
  })
  return { pages: [...pages], files: [...files] }
}

export function firstImageFile(md: string): string | null {
  let found: string | null = null
  walk(parseMd(md), node => {
    if (!found && node.type === 'image' && typeof node.url === 'string' && node.url.startsWith('file:')) found = node.url.slice(5)
  })
  return found
}

export interface RenderResolver {
  page(id: string): { title: string, href: string } | null
  file(id: string): string
}

const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'ruby', 'rt', 'rp', 'details', 'summary', 'kbd', 'sup', 'sub', 'aside', 'mark', 'u'],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'className'],
    // The default schema pins a's className to footnote values; replace it so mention classes survive.
    a: [...(defaultSchema.attributes?.a ?? []).filter(a => !(Array.isArray(a) && a[0] === 'className')), 'className', 'dataPageId'],
    div: [...(defaultSchema.attributes?.div ?? []), 'dataViewId'],
  },
}

function directivesToHast(resolver: RenderResolver) {
  return (tree: Node) => {
    walk(tree, node => {
      if (node.type === 'image' && typeof node.url === 'string' && node.url.startsWith('file:')) {
        node.url = resolver.file(node.url.slice(5))
      }
      if (node.type === 'textDirective' && node.name === 'page') {
        const id = directiveId(node) ?? ''
        const target = resolver.page(id)
        const label = node.children?.length ? null : (target?.title || '未命名')
        node.data = {
          hName: 'a',
          hProperties: {
            href: target ? target.href : '#',
            className: target ? ['page-mention'] : ['page-mention', 'red-link'],
            dataPageId: id,
          },
          ...(label !== null ? { hChildren: [{ type: 'text', value: target ? label : `${label === '未命名' ? id : label}（不存在）` }] } : {}),
        }
      } else if (node.type === 'leafDirective' && node.name === 'view') {
        node.data = { hName: 'div', hProperties: { className: ['view-embed'], dataViewId: directiveId(node) ?? '' }, hChildren: [] }
      } else if (node.type === 'containerDirective' && node.name === 'callout') {
        const attrs = (node.attributes ?? {}) as Record<string, string>
        node.data = { hName: 'aside', hProperties: { className: ['callout', `callout-${attrs.type || 'note'}`] } }
      } else if (node.type === 'textDirective' || node.type === 'leafDirective' || node.type === 'containerDirective') {
        // Unknown directive: keep it visible instead of silently dropping text.
        const name = node.name as string
        node.data = { hName: node.type === 'textDirective' ? 'span' : 'div', hProperties: { className: ['directive-unknown'], title: name } }
      }
    })
  }
}

export function renderHtml(md: string, resolver: RenderResolver): string {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDirective)
    .use(() => directivesToHast(resolver))
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, schema)
    .use(rehypeStringify)
  return String(processor.processSync(md))
}
