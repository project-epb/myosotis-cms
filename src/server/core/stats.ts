import { sql } from 'drizzle-orm'
import type { DB } from '../db'
import { MARK_LENGTH_STORED, MARK_OPEN } from '@/shared/page-text'
import { STATS_DAYS, dayNumber, summarizeEdits, type EditGroup, type WorkspaceStats } from '@/shared/stats'

// A workspace's size and activity (spec: 2026-12-26-workspace-stats). Counts cover pages the owner cannot open, so no
// title may ever be part of the answer.

/**
 * Bytes of the workspace's contents by where they are needed: 0 a live page's current version, 1 only older versions of
 * live pages, 2 only trashed pages. Not `content.size`: that one counts UTF-16 units.
 */
export const contentBytes = (workspaceId: string) => sql`
  with used as (
    select s.content_sha1 as sha1, min(case when p.deleted_at is not null then 2 when s.rev_id = p.latest_rev_id then 0 else 1 end) as place
    from page p join revision r on r.page_id = p.id join slot s on s.rev_id = r.id
    where p.workspace_id = ${workspaceId} group by s.content_sha1
  )
  select u.place as place, sum(length(cast(c.body as blob))) as bytes from used u join content c on c.sha1 = u.sha1 group by u.place`

/** `offset`: the reader's Date.getTimezoneOffset(). */
export async function workspaceStats(db: DB, workspaceId: string, offset: number): Promise<WorkspaceStats> {
  const today = dayNumber(Date.now(), offset)
  const day = sql`cast((r.updated_at - ${offset * 60_000}) / 86400000 as integer)`
  const [[pages], [words], contents, files, edits] = await Promise.all([
    db.all<{ pages: number, collections: number, publicPages: number, trashed: number }>(sql`
      select count(*) filter (where deleted_at is null) as pages,
        count(*) filter (where deleted_at is null and kind = 'collection') as collections,
        count(*) filter (where deleted_at is null and is_public = 1) as publicPages,
        count(*) filter (where deleted_at is not null) as trashed
      from page where workspace_id = ${workspaceId}`),
    db.all<{ n: number }>(sql`
      select coalesce(sum(length(x.text) - ${MARK_LENGTH_STORED} * (length(x.text) - length(replace(x.text, ${MARK_OPEN}, '')))), 0) as n
      from page p join page_text x on x.page_id = p.id where p.workspace_id = ${workspaceId} and p.deleted_at is null`),
    db.all<{ place: number, bytes: number }>(contentBytes(workspaceId)),
    db.all<{ image: number, count: number, bytes: number }>(sql`
      select f.mime like 'image/%' as image, count(*) as count, sum(f.size) as bytes
      from file_workspace w join file f on f.id = w.file_id where w.workspace_id = ${workspaceId} group by 1`),
    // Days before the ones shown fall into one group, so the answer stays small however long the history is.
    db.all<EditGroup>(sql`
      select r.source as source, r.user_id as userId, u.name as name, case when ${day} > ${today - STATS_DAYS} then ${day} end as day, count(*) as n
      from page p join revision r on r.page_id = p.id left join user u on u.id = r.user_id
      where p.workspace_id = ${workspaceId} and p.deleted_at is null group by 1, 2, 4`),
  ])
  const bytesAt = (place: number) => contents.find(c => c.place === place)?.bytes ?? 0
  const filesOf = (image: number) => { const f = files.find(x => x.image === image); return { count: f?.count ?? 0, bytes: f?.bytes ?? 0 } }
  return {
    storage: { current: bytesAt(0), history: bytesAt(1), trash: bytesAt(2), images: filesOf(1), otherFiles: filesOf(0) },
    trashedPages: pages.trashed, pages: pages.pages, collections: pages.collections, publicPages: pages.publicPages,
    characters: words.n,
    ...summarizeEdits(edits, today),
  }
}
