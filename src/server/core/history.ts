import { and, count, desc, eq, inArray, lte } from 'drizzle-orm'
import { structuredPatch } from 'diff'
import type { DB } from '../db'
import * as t from '../db/schema'

// Reading a page's versions for agents and scripts (spec: 2026-12-26-mcp-history). The admin's history page diffs in
// the browser instead.

const versionFields = {
  id: t.revision.id, pageId: t.revision.pageId, parentRevId: t.revision.parentRevId, source: t.revision.source, comment: t.revision.comment,
  createdAt: t.revision.createdAt, updatedAt: t.revision.updatedAt, user: t.user.name, delta: t.log.delta,
}
/** A content change's log row carries the revision's id. */
const versions = (db: DB) => db.select(versionFields).from(t.revision)
  .leftJoin(t.user, eq(t.user.id, t.revision.userId)).leftJoin(t.log, eq(t.log.id, t.revision.id))

export type Version = Awaited<ReturnType<typeof listVersions>>['rows'][number]

/**
 * A page's versions, newest first. `until` keeps those last saved by then, so the first is how the page stood at that
 * moment; one still being merged into at the time is left out, as its text of that moment is gone.
 */
export async function listVersions(db: DB, pageId: string, q: { until?: number, limit: number, offset: number }) {
  const where = and(eq(t.revision.pageId, pageId), q.until === undefined ? undefined : lte(t.revision.updatedAt, q.until))
  const [rows, [{ n }]] = await Promise.all([
    versions(db).where(where).orderBy(desc(t.revision.createdAt), desc(t.revision.id)).limit(q.limit).offset(q.offset),
    db.select({ n: count() }).from(t.revision).where(where),
  ])
  return { rows, total: n }
}

export async function versionsById(db: DB, ids: string[]) {
  return new Map((await versions(db).where(inArray(t.revision.id, ids))).map(v => [v.id, v]))
}

/**
 * Added and removed lines past this and no diff is made: the search costs up to the square of it, and a Worker
 * request that runs out of CPU time is killed without an answer.
 */
const MAX_EDITS = 2000

/** Unified diff hunks, '' when equal, null when the two differ too much. */
export function lineDiff(before: string, after: string): string | null {
  if (before === after) return ''
  // Without its line break the last line would count as changed whenever something is added after it.
  const closed = (s: string) => !s || s.endsWith('\n') ? s : s + '\n'
  const patch = structuredPatch('', '', closed(before), closed(after), undefined, undefined, { context: 3, maxEditLength: MAX_EDITS })
  if (!patch) return null
  return patch.hunks.map(h => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines].join('\n')).join('\n')
}
