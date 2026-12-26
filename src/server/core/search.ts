import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import type { ContentModel } from '@/shared/model'
import { VIEW, accessWhere, type Reader } from './access'
import { fillTitles } from './page-text'

export interface SearchHit { id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: boolean, contentModel: ContentModel, snippet: string, inTitle: boolean, /** Characters in the body (a TSX page's source, a canvas's JSON), properties not counted. */ bodyLength: number, updatedAt: number }
export interface SearchOptions {
  limit?: number
  offset?: number
  /** Only pages below this one (its descendants, not itself). */
  under?: string
  /** For a website: pages are not found by what only their internal properties link to. */
  site?: boolean
}

const SNIPPET_RADIUS = 40
const MAX_TERMS = 6
const MAX_COUNT = 10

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
  if (!q) return { total: 0, hits: [] }
  const terms = [...new Set(q.split(/\s+/))].slice(0, MAX_TERMS)
  const pat = (t: string) => `%${t.replace(/[\\%_]/g, m => '\\' + m)}%`
  // A subtree by its parent links; workspaces are small enough that walking it per search is cheap.
  const scope = opts.under ? sql` and p.id in (with recursive sub(id) as (
      select id from page where parent_id = ${opts.under} and deleted_at is null
      union all select c.id from page c join sub on c.parent_id = sub.id where c.deleted_at is null
    ) select id from sub)` : sql``
  // Titles first, then the links to them (CROSS JOIN again), so few link rows are read.
  const linked = (t: string) => sql`p.id in (select l.from_page from page x cross join page_link l on l.to_page = x.id
    where x.title like ${pat(t)} escape '\\' and x.deleted_at is null and ${accessWhere(r, VIEW, 'x')}${opts.site ? sql` and l.internal = 0` : sql``})`
  const every = sql.join(terms.map(t => sql`(f.title like ${pat(t)} escape '\\' or f.body like ${pat(t)} escape '\\' or ${linked(t)})`), sql` and `)
  const where = sql`p.deleted_at is null and ${every} and ${accessWhere(r, VIEW, 'p')}${scope}`
  const inTitle = sql.join(terms.map(t => sql`(f.title like ${pat(t)} escape '\\')`), sql` + `)
  // Occurrences in the body by how much shorter it gets without the term; lower() for ASCII case.
  const often = sql.join(terms.map(t => sql`min(${MAX_COUNT}, (length(f.body) - length(replace(lower(f.body), ${t.toLowerCase()}, ''))) / ${t.length})`), sql` + `)
  // Join by rowid, pages first (CROSS JOIN fixes the order in SQLite). page_fts.page_id is unindexed: joining on
  // it scans the whole index once per page, enough to stall D1 for every other request.
  const joined = sql`page p cross join page_fts f on f.rowid = p.fts_rowid`
  const [{ n }] = await db.all<{ n: number }>(sql`select count(*) as n from ${joined} where ${where}`)
  const rows = await db.all<{ id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, icon: string | null, isPublic: number, contentModel: ContentModel, updatedAt: number, inTitle: number }>(sql`
    select p.id as id, p.title as title, p.slug as slug, p.kind as kind, p.parent_id as parentId, p.icon as icon, p.is_public as isPublic, p.content_model as contentModel, p.updated_at as updatedAt,
      (${inTitle}) as inTitle
    from ${joined}
    where ${where}
    order by lower(p.title) = lower(${q}) desc, inTitle desc, p.title like ${pat(terms[0]).slice(1)} escape '\\' desc, (${often}) desc, p.updated_at desc
    limit ${opts.limit ?? 30} offset ${opts.offset ?? 0}`)
  // For the hits only: body sizes (the index holds the words of a body, not the body), and what snippets are cut from.
  const more = new Map<string, { size: number, text: string | null, excerpt: string | null }>()
  if (rows.length) {
    const found = await db.all<{ id: string, size: number, text: string | null, excerpt: string | null }>(sql`
      select p.id as id, length(c.body) as size, x.text as text, x.excerpt as excerpt from page p
      join slot s on s.rev_id = p.latest_rev_id and s.role = 'main' join content c on c.sha1 = s.content_sha1
      left join page_text x on x.page_id = p.id
      where p.id in (${sql.join(rows.map(r => sql`${r.id}`), sql`, `)})`)
    for (const f of found) more.set(f.id, f)
  }
  // A page whose title holds every term is about it: its opening says more than a passing mention.
  const titled = rows.map(r => r.inTitle === terms.length)
  // Titles go in before the text is cut: a term may be found in the title of a page it mentions.
  const filled = await fillTitles(db, r, [...rows.map((r, i) => titled[i] ? '' : more.get(r.id)?.text ?? ''), ...rows.map(r => more.get(r.id)?.excerpt ?? '')])
  return {
    total: n,
    hits: rows.map((r, i) => ({
      id: r.id, title: r.title, slug: r.slug, kind: r.kind, parentId: r.parentId, icon: r.icon, isPublic: !!r.isPublic, contentModel: r.contentModel,
      // The text lacks a term found in the title of a page it links to under another label.
      snippet: snippetOf(filled[i], terms) ?? filled[rows.length + i], inTitle: titled[i], bodyLength: more.get(r.id)?.size ?? 0, updatedAt: r.updatedAt,
    })),
  }
}

/** The words around the first of `terms` that `text` holds; null when it holds none. */
function snippetOf(text: string, terms: string[]): string | null {
  const lower = text.toLowerCase()
  const term = terms.find(t => lower.includes(t.toLowerCase()))
  if (!term) return null
  const at = lower.indexOf(term.toLowerCase()), end = at + term.length + SNIPPET_RADIUS
  return (at > SNIPPET_RADIUS ? '…' : '') + text.slice(Math.max(0, at - SNIPPET_RADIUS), end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '')
}
