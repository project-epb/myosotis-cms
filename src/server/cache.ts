import { sql, type SQL } from 'drizzle-orm'
import type { DB } from './db'

// Read caching for the public surfaces (site, share links, CMS API). Each workspace has an epoch, and every change in it
// bumps that; cache keys and ETags include it, so a change invalidates its whole workspace at once, nothing is ever served
// stale, and other workspaces keep what they have. That holds because a reader reads one workspace only (core/access.ts):
// whatever a response shows comes from there, or from what bumps the shared epoch.
// Keys and ETags also carry the deployment's version: a deploy that changes how pages render must not
// keep serving the old rendering until the next content edit.

let deployment = 'dev'
/** The running deployment's version id (from the version_metadata binding). */
export const setDeployment = (id: string | undefined) => { if (id) deployment = id }

const SHARED = 'epoch'
const keyOf = (workspaceId: string) => `${SHARED}:${workspaceId}`
/** `keys`: a query of one column, column1. */
const bump = (db: DB, keys: SQL) => db.run(sql`insert into meta (key, value) select k.column1, 1 from (${keys}) k where true on conflict(key) do update set value = value + 1`)

/** After a change to what a workspace shows. */
export const bumpEpoch = (db: DB, workspaceId: string) => bump(db, sql`values (${keyOf(workspaceId)})`)
/** After a change to a file: every workspace that has it. */
export const bumpEpochOfFile = (db: DB, fileId: string) => bump(db, sql`select ${keyOf('')} || workspace_id as column1 from file_workspace where file_id = ${fileId}`)
/** After a change that reaches every workspace: the instance's settings, what a token may read. */
export const bumpSharedEpoch = (db: DB) => bump(db, sql`values (${SHARED})`)

/** Names the workspace a response is about: by a page in it, its alias or id, or a share link of a page in it. */
export type Scope = { page: string } | { space: string } | { share: string }

/** The workspace and its epochs, in the one query a cache hit costs; null when there is no such workspace. A share link that expired names none: time moves no epoch, so its cached pages would go on being served. */
async function versionOf(db: DB, scope: Scope): Promise<string | null> {
  const where = 'page' in scope ? sql`w.id = (select workspace_id from page where id = ${scope.page})`
    : 'share' in scope ? sql`w.id = (select p.workspace_id from share_link s join page p on p.id = s.page_id where s.token = ${scope.share} and (s.expires_at is null or s.expires_at > ${Date.now()}))`
    // An alias goes before an id, as in resolveWorkspace.
    : sql`w.alias = ${scope.space.toLowerCase()} or w.id = ${scope.space} order by w.alias = ${scope.space.toLowerCase()} desc limit 1`
  const [row] = await db.all<{ id: string, shared: number | null, own: number | null }>(sql`
    select w.id as id, (select value from meta where key = ${SHARED}) as shared, (select value from meta where key = ${keyOf('')} || w.id) as own
    from workspace w where ${where}`)
  // The id is part of it: an alias can pass to another workspace, whose epoch may be the same number.
  return row ? `${row.id}-${row.shared ?? 0}-${row.own ?? 0}` : null
}

/** Nothing here goes by time; this only lets go of what nobody asks for any more. */
const TTL = 30 * 86_400

/**
 * Serve `parts` from the Cache API when the epochs of `scope` have not moved, else build the response and store it.
 * Only 200s are stored, and nothing where there is no such workspace. `parts` must capture everything the response depends on besides content.
 */
export async function cached(db: DB, origin: string, scope: Scope, parts: string[], build: () => Promise<Response>, ifNoneMatch?: string): Promise<Response> {
  const version = await versionOf(db, scope)
  if (version === null) return build()
  // Deployment and epochs together version the response: a client holding them gets a 304 without any work.
  const etag = `W/"${deployment}-${version}"`
  if (ifNoneMatch && ifNoneMatch === etag) return new Response(null, { status: 304, headers: { etag } })
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
  if (!cache) { const res = await build(); res.headers.set('etag', etag); return res }
  const key = new Request(`${origin}/__cache/${deployment}/${version}/${parts.map(encodeURIComponent).join('/')}`)
  const hit = await cache.match(key)
  if (hit) {
    // The edge keeps it for long; browsers get the response's own policy back.
    const out = new Response(hit.body, hit)
    out.headers.set('cache-control', hit.headers.get('x-client-cache-control') ?? 'no-cache')
    out.headers.delete('x-client-cache-control')
    out.headers.set('etag', etag)
    return out
  }
  const res = await build()
  if (res.status === 200) {
    const stored = new Response(res.clone().body, res)
    stored.headers.set('x-client-cache-control', res.headers.get('cache-control') ?? 'no-cache')
    stored.headers.set('cache-control', `public, max-age=${TTL}`)
    await cache.put(key, stored)
  }
  res.headers.set('etag', etag)
  return res
}
