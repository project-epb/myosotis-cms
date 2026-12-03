// Reads a WXR file (WordPress "Tools → Export") into the same table rows readDump gives for a database dump
// (wp_posts, wp_postmeta, wp_terms, wp_term_taxonomy, wp_term_relationships, wp_users, wp_options), so the
// conversion does not care which one it got. WXR is machine-written in a fixed shape, so fields are taken by tag
// after every CDATA section is lifted out (bodies may contain anything, `</item>` included); no XML library.
// Posts carry one extra column, `link`: the permalink the site itself reported.
import type { Row } from './sql'

export function isWxr(text: string): boolean {
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<rss\b/.test(text)
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decodeEntities = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? m)

export function readWxr(xml: string): Map<string, Row[]> {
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

  const head = text.slice(0, text.search(/<item>/) >= 0 ? text.search(/<item>/) : text.length)
  const home = field(head, 'wp:base_blog_url') || field(head, 'link')
  const options: Row[] = [
    { option_name: 'home', option_value: home },
    { option_name: 'siteurl', option_value: field(head, 'wp:base_site_url') || home },
    { option_name: 'blogname', option_value: field(head, 'title') },
    { option_name: 'blogdescription', option_value: field(head, 'description') },
  ]

  // Authors: posts name them by login.
  const users: Row[] = blocks(head, 'wp:author').map(a => ({
    ID: field(a, 'wp:author_login'), user_login: field(a, 'wp:author_login'), display_name: field(a, 'wp:author_display_name'),
  }))

  // Terms: wp:term (current exports) or wp:category / wp:tag (older ones), parents by slug.
  const terms = new Map<string, { id: string, taxonomy: string, slug: string, name: string, parentSlug: string }>()
  const addTerm = (t: { id: string, taxonomy: string, slug: string, name: string, parentSlug: string }) => {
    if (t.id && !terms.has(`${t.taxonomy}/${t.slug}`)) terms.set(`${t.taxonomy}/${t.slug}`, t)
  }
  for (const b of blocks(head, 'wp:term')) addTerm({ id: field(b, 'wp:term_id'), taxonomy: field(b, 'wp:term_taxonomy'), slug: field(b, 'wp:term_slug'), name: field(b, 'wp:term_name'), parentSlug: field(b, 'wp:term_parent') })
  for (const b of blocks(head, 'wp:category')) addTerm({ id: field(b, 'wp:term_id'), taxonomy: 'category', slug: field(b, 'wp:category_nicename'), name: field(b, 'wp:cat_name'), parentSlug: field(b, 'wp:category_parent') })
  for (const b of blocks(head, 'wp:tag')) addTerm({ id: field(b, 'wp:term_id'), taxonomy: 'post_tag', slug: field(b, 'wp:tag_slug'), name: field(b, 'wp:tag_name'), parentSlug: '' })
  const termRows: Row[] = [], taxonomyRows: Row[] = []
  for (const t of terms.values()) {
    termRows.push({ term_id: t.id, name: t.name, slug: t.slug })
    const parent = t.parentSlug ? terms.get(`${t.taxonomy}/${t.parentSlug}`)?.id ?? '0' : '0'
    // term_taxonomy_id is the term id: WXR does not carry the real one, and nothing else refers to it.
    taxonomyRows.push({ term_taxonomy_id: t.id, term_id: t.id, taxonomy: t.taxonomy, parent })
  }

  const posts: Row[] = [], postmeta: Row[] = [], relationships: Row[] = []
  for (const raw of blocks(text, 'item')) {
    // Comments carry their own meta_key/meta_value; drop them before reading the post's own fields.
    const item = raw.replace(/<wp:comment>[\s\S]*?<\/wp:comment>/g, '')
    const id = field(item, 'wp:post_id')
    posts.push({
      ID: id,
      post_type: field(item, 'wp:post_type'),
      post_status: field(item, 'wp:status'),
      post_title: field(item, 'title'),
      post_content: field(item, 'content:encoded'),
      post_excerpt: field(item, 'excerpt:encoded'),
      post_date: field(item, 'wp:post_date'),
      post_name: field(item, 'wp:post_name'),
      post_parent: field(item, 'wp:post_parent') || '0',
      menu_order: field(item, 'wp:menu_order') || '0',
      post_author: field(item, 'dc:creator'),
      guid: field(item, 'guid'),
      link: field(item, 'link'),
    })
    for (const m of blocks(item, 'wp:postmeta')) postmeta.push({ post_id: id, meta_key: field(m, 'wp:meta_key'), meta_value: field(m, 'wp:meta_value') })
    for (const m of item.matchAll(/<category\s+domain="([^"]*)"\s+nicename="([^"]*)"/g)) {
      const t = terms.get(`${decodeEntities(m[1])}/${decodeEntities(m[2])}`)
      if (t) relationships.push({ object_id: id, term_taxonomy_id: t.id })
    }
  }

  return new Map<string, Row[]>([
    ['wp_options', options], ['wp_users', users], ['wp_terms', termRows], ['wp_term_taxonomy', taxonomyRows],
    ['wp_term_relationships', relationships], ['wp_posts', posts], ['wp_postmeta', postmeta],
  ])
}
