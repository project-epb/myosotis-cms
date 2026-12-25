import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { ulid } from 'ulid'
import type { DB } from '../db'
import * as t from '../db/schema'
import { LEGACY_VISIBILITY_KEY, SYS, encodeSlot, ownAccess, ownPublic, type Props, type SlotRole, type SlotsPayload } from '@/shared/model'
import type { LogAction, LogDetail, LogRow } from '@/shared/log'
import { FULL, VIEW, accessWhere, permitted, type Reader } from './access'

// The log of what was done to pages (spec: 2026-12-24-recent-changes).

export interface By { userId: string, source?: string }
interface LoggedPage { id: string, workspaceId: string, title: string }

/** An action other than a content change. */
export async function logAction(db: DB, action: LogAction, page: LoggedPage, by: By, detail: LogDetail) {
  await db.insert(t.log).values({ id: ulid(), workspaceId: page.workspaceId, pageId: page.id, title: page.title, action, userId: by.userId, source: by.source ?? 'web', detail, at: Date.now() })
}

const withoutAccess = ({ [SYS.access]: _a, [SYS.public]: _p, [LEGACY_VISIBILITY_KEY]: _v, ...rest }: Props) => encodeSlot('props', rest)

/** The log writes for a saved revision, to run in the batch that writes the revision. */
export function logRevision(db: DB, r: {
  revId: string, page: LoggedPage, first: boolean, before: SlotsPayload, after: SlotsPayload, changed: SlotRole[]
  userId: string, source: string, comment: string, at: number
}) {
  const was = r.before.props ?? {}, now = r.after.props ?? was
  const title = r.after.props ? String(now[SYS.title] ?? '') : r.page.title
  const row = { workspaceId: r.page.workspaceId, pageId: r.page.id, title, userId: r.userId, source: r.source, revId: r.revId, at: r.at }

  const detail: LogDetail = {}
  if (!r.first && ownAccess(was) !== ownAccess(now)) detail.access = [ownAccess(was) ?? null, ownAccess(now) ?? null]
  if (!r.first && ownPublic(was) !== ownPublic(now)) detail.public = [ownPublic(was) ?? null, ownPublic(now) ?? null]
  const access = !!detail.access || !!detail.public
  const accessOnly = access && r.changed.length === 1 && withoutAccess(was) === withoutAccess(now)

  const delta = r.after.main === undefined ? 0 : r.after.main.length - (r.before.main ?? '').length
  return [
    // Its own row: later edits merging into the revision would bury it.
    ...(access ? [db.insert(t.log).values({ ...row, id: ulid(), action: 'access', detail })] : []),
    ...(accessOnly ? [] : [
      db.insert(t.log).values({ ...row, id: r.revId, action: r.first ? 'create' : r.source === 'rollback' ? 'rollback' : 'edit', delta, comment: r.comment })
        .onConflictDoUpdate({ target: t.log.id, set: { title, at: r.at, delta: sql`coalesce(${t.log.delta}, 0) + ${delta}`, ...(r.comment ? { comment: r.comment } : {}) } }),
    ]),
  ]
}

export const LOG_PAGE = 100

/** A page of the workspace's log, newest first, as far as the reader may see the pages it is about. */
export async function recentChanges(db: DB, r: Reader, q: { who?: 'bot' | 'other', before?: string, since?: number, limit?: number }) {
  const limit = Math.min(q.limit ?? LOG_PAGE, LOG_PAGE)
  const here = sql`${t.page.workspaceId} = ${t.log.workspaceId}`
  // A purged page has no access settings left, and one in another workspace is that workspace's business.
  const owner = r.role === 'owner' && r.personal && r.cap >= FULL && !r.scopePageId
  const visible = owner ? sql`(${t.page.id} is null or not ${here} or ${accessWhere(r, VIEW)})` : accessWhere(r, VIEW)
  const [, at, id] = q.before?.match(/^(\d+)_(\w+)$/) ?? []
  const found = await db.select({ log: t.log, page: t.page, user: t.user.name }).from(t.log)
    .leftJoin(t.page, eq(t.page.id, t.log.pageId))
    .leftJoin(t.user, eq(t.user.id, t.log.userId))
    .where(and(
      eq(t.log.workspaceId, r.workspaceId), visible,
      at ? sql`(${t.log.at}, ${t.log.id}) < (${Number(at)}, ${id})` : undefined,
      q.since === undefined ? undefined : gte(t.log.at, q.since),
      q.who === 'bot' ? sql`${t.log.source} like 'agent:%'` : q.who === 'other' ? sql`${t.log.source} not like 'agent:%'` : undefined,
    ))
    .orderBy(desc(t.log.at), desc(t.log.id)).limit(limit + 1)
  const more = found.length > limit
  const page = found.slice(0, limit)

  const parentIds = page.flatMap(({ log }) => [log.detail?.from, log.detail?.to]).filter(x => !!x) as string[]
  const seen = await permitted(db, r, parentIds)
  const titles = new Map<string, string>()
  if (seen.size) for (const p of await db.select({ id: t.page.id, title: t.page.title }).from(t.page).where(sql`${t.page.id} in (select value from json_each(${JSON.stringify([...seen])}))`)) titles.set(p.id, p.title)

  const rows = page.map(({ log, page: p, user }): Omit<LogRow, 'path'> => {
    const inside = p?.workspaceId === log.workspaceId ? p : null
    const { workspaceId: _ws, userId: _u, title, ...rest } = log
    return {
      ...rest, user, title: inside?.title ?? title, kind: inside?.kind ?? 'page', icon: inside?.icon ?? null,
      state: !inside ? 'gone' : inside.deletedAt ? 'trashed' : 'live',
      parents: Object.fromEntries([log.detail?.from, log.detail?.to].filter(x => !!x && titles.has(x)).map(x => [x!, titles.get(x!)!])),
    }
  })
  const last = page.at(-1)?.log
  return { rows, next: more && last ? `${last.at}_${last.id}` : null }
}
