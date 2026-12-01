import { sql } from 'drizzle-orm'
import type { DB } from './db'

// Read caching for the public surfaces (site, share links, CMS API). Every content change bumps one
// global epoch; cache keys include it, so a change invalidates everything at once and nothing is ever
// served stale. Edits are rare next to reads, so the single-row epoch read is the whole cost of a hit.
// Keys and ETags also carry the deployment's version: a deploy that changes how pages render must not
// keep serving the old rendering until the next content edit.

let deployment = 'dev'
/** The running deployment's version id (from the version_metadata binding). */
export const setDeployment = (id: string | undefined) => { if (id) deployment = id }

export async function bumpEpoch(db: DB) {
  await db.run(sql`insert into meta (key, value) values ('epoch', 1) on conflict(key) do update set value = value + 1`)
}

async function epoch(db: DB) {
  const row = await db.get<{ value: number }>(sql`select value from meta where key = 'epoch'`)
  return row?.value ?? 0
}

const TTL = 86_400

/**
 * Serve `parts` from the Cache API when the epoch has not moved, else build the response and store it.
 * Only 200s are stored. `parts` must capture everything the response depends on besides content.
 */
export async function cached(db: DB, origin: string, parts: string[], build: () => Promise<Response>, ifNoneMatch?: string): Promise<Response> {
  const e = await epoch(db)
  // Deployment and epoch together version the response: a client holding them gets a 304 without any work.
  const etag = `W/"${deployment}-${e}"`
  if (ifNoneMatch && ifNoneMatch === etag) return new Response(null, { status: 304, headers: { etag } })
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
  if (!cache) { const res = await build(); res.headers.set('etag', etag); return res }
  const key = new Request(`${origin}/__cache/${deployment}/${e}/${parts.map(encodeURIComponent).join('/')}`)
  const hit = await cache.match(key)
  if (hit) {
    // The edge keeps it for a day; browsers get the response's own policy back.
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
