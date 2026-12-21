import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import { VIEW, accessWhere, type Reader } from './access'

export interface SearchHit { id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: boolean, contentModel: 'markdown' | 'tsx', snippet: string, inTitle: boolean, /** Characters in the body (a TSX page's source). */ length: number, updatedAt: number }
export interface SearchOptions {
  limit?: number
  offset?: number
  /** Only pages below this one (its descendants, not itself). */
  under?: string
}

const SNIPPET_RADIUS = 40
const LEAD_LENGTH = 150

/** The opening of an indexed body as plain text: the snippet of a hit found only in its title. */
function lead(body: string) {
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|:{2,}\w*.*$)/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > LEAD_LENGTH ? text.slice(0, LEAD_LENGTH) + '…' : text
}

/**
 * Substring search over page_fts (trigram) inside the reader's workspace. Title hits rank before body hits: the
 * exact title first, then titles starting with the query, then the rest; newer first within each.
 * Access is filtered in SQL so `total` counts exactly what the reader may see.
 */
export async function search(db: DB, r: Reader, raw: string, opts: SearchOptions = {}): Promise<{ total: number, hits: SearchHit[] }> {
  const q = raw.trim()
  if (!q) return { total: 0, hits: [] }
  const pattern = `%${q.replace(/[\\%_]/g, m => '\\' + m)}%`
  // A subtree by its parent links; workspaces are small enough that walking it per search is cheap.
  const scope = opts.under ? sql` and p.id in (with recursive sub(id) as (
      select id from page where parent_id = ${opts.under} and deleted_at is null
      union all select c.id from page c join sub on c.parent_id = sub.id where c.deleted_at is null
    ) select id from sub)` : sql``
  const where = sql`p.deleted_at is null and (f.title like ${pattern} escape '\\' or f.body like ${pattern} escape '\\')
    and ${accessWhere(r, VIEW, 'p')}${scope}`
  const [{ n }] = await db.all<{ n: number }>(sql`select count(*) as n from page_fts f join page p on p.id = f.page_id where ${where}`)
  const rows = await db.all<{ id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: number, contentModel: 'markdown' | 'tsx', updatedAt: number, body: string, inTitle: number }>(sql`
    select p.id as id, p.title as title, p.slug as slug, p.kind as kind, p.parent_id as parentId, p.icon as icon, p.is_public as isPublic, p.content_model as contentModel, p.updated_at as updatedAt,
      f.body as body, (f.title like ${pattern} escape '\\') as inTitle
    from page_fts f join page p on p.id = f.page_id
    where ${where}
    order by lower(p.title) = lower(${q}) desc, p.title like ${pattern.slice(1)} escape '\\' desc, inTitle desc, p.updated_at desc
    limit ${opts.limit ?? 30} offset ${opts.offset ?? 0}`)
  const needle = q.toLowerCase()
  // Body sizes for the hits only: the index holds a rewritten body (and a TSX page's description), not the body.
  const sizes = new Map<string, number>()
  if (rows.length) {
    const sized = await db.all<{ id: string, n: number }>(sql`select p.id as id, length(c.body) as n from page p
      join slot s on s.rev_id = p.latest_rev_id and s.role = 'main' join content c on c.sha1 = s.content_sha1
      where p.id in (${sql.join(rows.map(r => sql`${r.id}`), sql`, `)})`)
    for (const s of sized) sizes.set(s.id, s.n)
  }
  return {
    total: n,
    hits: rows.map(r => {
      const at = r.body.toLowerCase().indexOf(needle)
      const snippet = at < 0 ? lead(r.body) : (at > SNIPPET_RADIUS ? '…' : '') + r.body.slice(Math.max(0, at - SNIPPET_RADIUS), at + q.length + SNIPPET_RADIUS).replace(/\s+/g, ' ') + (at + q.length + SNIPPET_RADIUS < r.body.length ? '…' : '')
      return { id: r.id, title: r.title, slug: r.slug, kind: r.kind, parentId: r.parentId, icon: r.icon, isPublic: !!r.isPublic, contentModel: r.contentModel, snippet, inTitle: !!r.inTitle, length: sizes.get(r.id) ?? 0, updatedAt: r.updatedAt }
    }),
  }
}
