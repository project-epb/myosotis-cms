import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import type { Visibility } from '@/shared/model'

export interface SearchHit { id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, snippet: string, inTitle: boolean }
export interface SearchOptions {
  limit?: number
  offset?: number
  /** Only pages whose effective visibility is one of these. */
  visibilities?: readonly Visibility[]
  /** Only pages inside this workspace (the top-level page and its subtree). */
  rootId?: string | null
}

const SNIPPET_RADIUS = 40

/**
 * Substring search over page_fts (trigram). Title hits rank before body hits. Visibility and workspace are
 * filtered in SQL so `total` counts exactly what the caller may see.
 */
export async function search(db: DB, raw: string, opts: SearchOptions = {}): Promise<{ total: number, hits: SearchHit[] }> {
  const q = raw.trim()
  if (!q) return { total: 0, hits: [] }
  const pattern = `%${q.replace(/[\\%_]/g, m => '\\' + m)}%`
  const scope = opts.rootId
    ? sql`with recursive sub(id) as (select ${opts.rootId} union all select p.id from page p join sub on p.parent_id = sub.id) `
    : sql``
  const where = sql`p.deleted_at is null and (f.title like ${pattern} escape '\\' or f.body like ${pattern} escape '\\')
    ${opts.visibilities ? sql`and p.visibility in (${sql.join(opts.visibilities.map(v => sql`${v}`), sql`, `)})` : sql``}
    ${opts.rootId ? sql`and p.id in (select id from sub)` : sql``}`
  const [{ n }] = await db.all<{ n: number }>(sql`${scope}select count(*) as n from page_fts f join page p on p.id = f.page_id where ${where}`)
  const rows = await db.all<{ id: string, title: string, slug: string | null, kind: 'page' | 'collection', parentId: string | null, body: string, inTitle: number }>(sql`${scope}
    select p.id as id, p.title as title, p.slug as slug, p.kind as kind, p.parent_id as parentId, f.body as body,
      (f.title like ${pattern} escape '\\') as inTitle
    from page_fts f join page p on p.id = f.page_id
    where ${where}
    order by inTitle desc, p.updated_at desc
    limit ${opts.limit ?? 30} offset ${opts.offset ?? 0}`)
  const needle = q.toLowerCase()
  return {
    total: n,
    hits: rows.map(r => {
      const at = r.body.toLowerCase().indexOf(needle)
      const snippet = at < 0 ? '' : (at > SNIPPET_RADIUS ? '…' : '') + r.body.slice(Math.max(0, at - SNIPPET_RADIUS), at + q.length + SNIPPET_RADIUS).replace(/\s+/g, ' ') + (at + q.length + SNIPPET_RADIUS < r.body.length ? '…' : '')
      return { id: r.id, title: r.title, slug: r.slug, kind: r.kind, parentId: r.parentId, snippet, inTitle: !!r.inTitle }
    }),
  }
}
