import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import type { ContentModel } from '@/shared/model'
import { VIEW, accessWhere, type Reader } from './access'

export interface SearchHit { id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: boolean, contentModel: ContentModel, snippet: string, inTitle: boolean, /** Characters in the body (a TSX page's source, a canvas's JSON), properties not counted. */ bodyLength: number, updatedAt: number }
export interface SearchOptions {
  limit?: number
  offset?: number
  /** Only pages below this one (its descendants, not itself). */
  under?: string
  /** Only pages of this kind. With it the query may be empty: every page of the kind, by title. */
  kind?: 'page' | 'collection'
  /** For a website: pages are not found by what only their internal properties link to. */
  site?: boolean
}

const SNIPPET_RADIUS = 40
const LEAD_LENGTH = 150
const MAX_TERMS = 6
const MAX_COUNT = 10

/** The opening of an indexed body (the body, then text property values) as plain text: a title hit's snippet. */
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
 * Substring search over page_fts (trigram) inside the reader's workspace. The query splits on spaces into terms
 * that must all appear, each in the title, the body ("服装设计师 穿越") or the title of a page linked from it: a
 * mention shows that title, which the index leaves out since not every reader of the one may see the other. Ranking: the exact title first, then
 * pages with more terms in their title, titles starting with the first term, then how often the terms occur in
 * the body (capped per term, so a long page does not win on length alone), newer first.
 * Access is filtered in SQL so `total` counts exactly what the reader may see.
 */
export async function search(db: DB, r: Reader, raw: string, opts: SearchOptions = {}): Promise<{ total: number, hits: SearchHit[] }> {
  const q = raw.trim()
  if (!q && !opts.kind) return { total: 0, hits: [] }
  const terms = [...new Set(q.split(/\s+/).filter(Boolean))].slice(0, MAX_TERMS)
  const pat = (t: string) => `%${t.replace(/[\\%_]/g, m => '\\' + m)}%`
  // A subtree by its parent links; workspaces are small enough that walking it per search is cheap.
  const scope = opts.under ? sql` and p.id in (with recursive sub(id) as (
      select id from page where parent_id = ${opts.under} and deleted_at is null
      union all select c.id from page c join sub on c.parent_id = sub.id where c.deleted_at is null
    ) select id from sub)` : sql``
  // Titles first, then the links to them (CROSS JOIN again), so few link rows are read.
  const linked = (t: string) => sql`p.id in (select l.from_page from page x cross join page_link l on l.to_page = x.id
    where x.title like ${pat(t)} escape '\\' and x.deleted_at is null and ${accessWhere(r, VIEW, 'x')}${opts.site ? sql` and l.internal = 0` : sql``})`
  const every = !terms.length ? sql`1` : sql.join(terms.map(t => sql`(f.title like ${pat(t)} escape '\\' or f.body like ${pat(t)} escape '\\' or ${linked(t)})`), sql` and `)
  const where = sql`p.deleted_at is null and ${every} and ${accessWhere(r, VIEW, 'p')}${opts.kind ? sql` and p.kind = ${opts.kind}` : sql``}${scope}`
  const inTitle = !terms.length ? sql`0` : sql.join(terms.map(t => sql`(f.title like ${pat(t)} escape '\\')`), sql` + `)
  // Occurrences in the body by how much shorter it gets without the term; lower() for ASCII case.
  const often = () => sql.join(terms.map(t => sql`min(${MAX_COUNT}, (length(f.body) - length(replace(lower(f.body), ${t.toLowerCase()}, ''))) / ${t.length})`), sql` + `)
  const order = !terms.length ? sql`p.title, p.id`
    : sql`lower(p.title) = lower(${q}) desc, inTitle desc, p.title like ${pat(terms[0]).slice(1)} escape '\\' desc, (${often()}) desc, p.updated_at desc`
  // Join by rowid, pages first (CROSS JOIN fixes the order in SQLite). page_fts.page_id is unindexed: joining on
  // it scans the whole index once per page, enough to stall D1 for every other request.
  const joined = sql`page p cross join page_fts f on f.rowid = p.fts_rowid`
  const [{ n }] = await db.all<{ n: number }>(sql`select count(*) as n from ${joined} where ${where}`)
  const rows = await db.all<{ id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: number, contentModel: ContentModel, updatedAt: number, body: string, inTitle: number }>(sql`
    select p.id as id, p.title as title, p.slug as slug, p.kind as kind, p.parent_id as parentId, p.icon as icon, p.is_public as isPublic, p.content_model as contentModel, p.updated_at as updatedAt,
      f.body as body, (${inTitle}) as inTitle
    from ${joined}
    where ${where}
    order by ${order}
    limit ${opts.limit ?? 30} offset ${opts.offset ?? 0}`)
  // Body sizes for the hits only: the index holds a rewritten body (a TSX page's description, a canvas's words), not the body.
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
      // A page whose title holds every term is about it: its opening says more than a passing mention.
      const titled = r.inTitle === terms.length
      const lower = r.body.toLowerCase()
      const term = titled ? undefined : terms.find(t => lower.includes(t.toLowerCase()))
      const at = term ? lower.indexOf(term.toLowerCase()) : -1
      const len = term?.length ?? 0
      const snippet = at < 0 ? lead(r.body) : (at > SNIPPET_RADIUS ? '…' : '') + r.body.slice(Math.max(0, at - SNIPPET_RADIUS), at + len + SNIPPET_RADIUS).replace(/\s+/g, ' ').trim() + (at + len + SNIPPET_RADIUS < r.body.length ? '…' : '')
      return { id: r.id, title: r.title, slug: r.slug, kind: r.kind, parentId: r.parentId, icon: r.icon, isPublic: !!r.isPublic, contentModel: r.contentModel, snippet, inTitle: titled, bodyLength: sizes.get(r.id) ?? 0, updatedAt: r.updatedAt }
    }),
  }
}
