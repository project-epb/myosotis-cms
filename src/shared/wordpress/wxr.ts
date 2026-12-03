// WXR (WordPress "Tools → Export") → the site's posts, terms and authors. WXR is machine-written in a fixed shape,
// so fields are taken by tag after every CDATA section is lifted out (bodies may contain anything, `</item>`
// included); no XML library. Pure: runs in the browser and in Node.

export interface WxrTerm { id: string, taxonomy: string, slug: string, name: string, parentId: string | null }
export interface WxrPost {
  id: string
  type: string
  status: string
  title: string
  content: string
  excerpt: string
  /** Local time, `YYYY-MM-DD HH:MM:SS`. */
  date: string
  parent: string
  menuOrder: number
  /** Author login. */
  author: string
  guid: string
  /** The permalink the site reported. */
  link: string
  meta: Map<string, string>
  /** Term ids, in the order the export lists them. */
  terms: string[]
}
export interface WxrSite {
  home: string
  name: string
  description: string
  /** Login → display name. */
  authors: Map<string, string>
  terms: Map<string, WxrTerm>
  posts: WxrPost[]
}

export function isWxr(text: string): boolean {
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<rss\b/.test(text.slice(0, 4096))
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? m)

export function readWxr(xml: string): WxrSite {
  if (!isWxr(xml)) throw new Error('不是 WordPress 导出文件（WXR）')
  // Lift CDATA out; WordPress splits a literal `]]>` across two sections, which joining restores.
  const cdata: string[] = []
  const text = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, body: string) => `\u0000${cdata.push(body) - 1}\u0000`)
  // Odd parts are CDATA references, kept verbatim; even ones plain text, entity-encoded and padded by indentation.
  const value = (raw: string) => raw.split(/\u0000(\d+)\u0000/).map((p, i) => i % 2 ? cdata[Number(p)] : decodeEntities(p.trim())).join('')
  const field = (scope: string, tag: string): string => {
    const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(scope)
    return m ? value(m[1]) : ''
  }
  const blocks = (scope: string, tag: string) => [...scope.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1])

  const firstItem = text.indexOf('<item>')
  const head = firstItem >= 0 ? text.slice(0, firstItem) : text
  const authors = new Map(blocks(head, 'wp:author').map(a => [field(a, 'wp:author_login'), field(a, 'wp:author_display_name') || field(a, 'wp:author_login')]))

  // wp:term (current exports) or wp:category / wp:tag (older ones); parents and posts name terms by slug.
  const bySlug = new Map<string, WxrTerm & { parentSlug: string }>()
  const add = (t: WxrTerm & { parentSlug: string }) => { if (t.id && !bySlug.has(`${t.taxonomy}/${t.slug}`)) bySlug.set(`${t.taxonomy}/${t.slug}`, t) }
  for (const b of blocks(head, 'wp:term')) add({ id: field(b, 'wp:term_id'), taxonomy: field(b, 'wp:term_taxonomy'), slug: field(b, 'wp:term_slug'), name: field(b, 'wp:term_name'), parentId: null, parentSlug: field(b, 'wp:term_parent') })
  for (const b of blocks(head, 'wp:category')) add({ id: field(b, 'wp:term_id'), taxonomy: 'category', slug: field(b, 'wp:category_nicename'), name: field(b, 'wp:cat_name'), parentId: null, parentSlug: field(b, 'wp:category_parent') })
  for (const b of blocks(head, 'wp:tag')) add({ id: field(b, 'wp:term_id'), taxonomy: 'post_tag', slug: field(b, 'wp:tag_slug'), name: field(b, 'wp:tag_name'), parentId: null, parentSlug: '' })
  const terms = new Map<string, WxrTerm>()
  for (const { parentSlug, ...t } of bySlug.values()) terms.set(t.id, { ...t, parentId: parentSlug ? bySlug.get(`${t.taxonomy}/${parentSlug}`)?.id ?? null : null })

  const posts: WxrPost[] = []
  for (const raw of blocks(text, 'item')) {
    // Comments carry their own meta_key/meta_value; drop them before reading the post's own fields.
    const item = raw.replace(/<wp:comment>[\s\S]*?<\/wp:comment>/g, '')
    posts.push({
      id: field(item, 'wp:post_id'),
      type: field(item, 'wp:post_type'),
      status: field(item, 'wp:status'),
      title: field(item, 'title'),
      content: field(item, 'content:encoded'),
      excerpt: field(item, 'excerpt:encoded'),
      date: field(item, 'wp:post_date'),
      parent: field(item, 'wp:post_parent') || '0',
      menuOrder: Number(field(item, 'wp:menu_order')) || 0,
      author: field(item, 'dc:creator'),
      guid: field(item, 'guid'),
      link: field(item, 'link'),
      meta: new Map(blocks(item, 'wp:postmeta').map(m => [field(m, 'wp:meta_key'), field(m, 'wp:meta_value')])),
      terms: [...item.matchAll(/<category\s+domain="([^"]*)"\s+nicename="([^"]*)"/g)]
        .map(m => bySlug.get(`${decodeEntities(m[1])}/${decodeEntities(m[2])}`)?.id).filter((id): id is string => !!id),
    })
  }

  return { home: (field(head, 'wp:base_blog_url') || field(head, 'link')).replace(/\/$/, ''), name: field(head, 'title'), description: field(head, 'description'), authors, terms, posts }
}
