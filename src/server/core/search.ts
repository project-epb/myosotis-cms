import { sql } from 'drizzle-orm'
import type { DB } from '../db'

export interface SearchHit { id: string, title: string, kind: 'page' | 'collection', parentId: string | null, snippet: string, inTitle: boolean }

const SNIPPET_RADIUS = 40

/** Substring search over page_fts (trigram). Title hits rank before body hits. */
export async function search(db: DB, raw: string, limit = 30): Promise<SearchHit[]> {
  const q = raw.trim()
  if (!q) return []
  const pattern = `%${q.replace(/[\\%_]/g, m => '\\' + m)}%`
  const rows = await db.all<{ id: string, title: string, kind: 'page' | 'collection', parentId: string | null, body: string, inTitle: number }>(sql`
    select p.id as id, p.title as title, p.kind as kind, p.parent_id as parentId, f.body as body,
      (f.title like ${pattern} escape '\\') as inTitle
    from page_fts f join page p on p.id = f.page_id
    where p.deleted_at is null and (f.title like ${pattern} escape '\\' or f.body like ${pattern} escape '\\')
    order by inTitle desc, p.updated_at desc
    limit ${limit}`)
  const needle = q.toLowerCase()
  return rows.map(r => {
    const at = r.body.toLowerCase().indexOf(needle)
    const snippet = at < 0 ? '' : (at > SNIPPET_RADIUS ? '…' : '') + r.body.slice(Math.max(0, at - SNIPPET_RADIUS), at + q.length + SNIPPET_RADIUS).replace(/\s+/g, ' ') + (at + q.length + SNIPPET_RADIUS < r.body.length ? '…' : '')
    return { id: r.id, title: r.title, kind: r.kind, parentId: r.parentId, snippet, inTitle: !!r.inTitle }
  })
}
