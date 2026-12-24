import { and, eq, isNull, sql } from 'drizzle-orm'
import { SYS } from '@/shared/model'
import type { DB } from '../db'
import * as t from '../db/schema'

/** A style page applied to a page, by its own setting or an ancestor's (spec: 2026-12-24-page-styles). */
export interface PageStyle {
  /** The style page. */
  id: string
  /** The page it is set on. */
  from: string
  updatedAt: number
  css: string
}

/**
 * The styles in effect on a page, farthest ancestor first: later ones win. For a batch, so built rather than raw
 * (drizzle's D1 batch cannot bind a raw query's parameters), with no two columns of the same name.
 */
export const pageStylesQuery = (db: DB, pageId: string) =>
  // Cross joins fix the order: up the chain first. Left to choose, SQLite reads the whole page table instead.
  db.select({ id: t.page.id, from: sql<string>`up.set_on`, updatedAt: t.page.updatedAt, css: sql<string>`coalesce(${t.content.body}, '')` })
    .from(sql`(with recursive chain(id, ws, depth) as (
        select id, workspace_id, 0 from page where id = ${pageId}
        union all select p.id, p.workspace_id, chain.depth + 1 from chain cross join page c on c.id = chain.id cross join page p on p.id = c.parent_id where chain.depth < 64)
      select chain.id as set_on, chain.ws, chain.depth, json_extract(v.value_json, '$') as style from chain
        cross join prop_value v on v.page_id = chain.id and v.property_id = ${SYS.style}
        left join prop_value o on o.page_id = chain.id and o.property_id = ${SYS.styleScope}
      where chain.depth = 0 or o.value_json is null or o.value_json <> '"page"') up`)
    .crossJoin(t.page)
    .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'main')))
    .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
    .where(and(sql`up.style = ${t.page.id}`, sql`up.ws = ${t.page.workspaceId}`, eq(t.page.contentModel, 'css'), isNull(t.page.deletedAt)))
    .orderBy(sql`up.depth desc`)
