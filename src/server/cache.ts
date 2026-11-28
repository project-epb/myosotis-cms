import { sql } from 'drizzle-orm'
import type { DB } from './db'

// Read caching for the public surfaces (site, share links, CMS API). Every content change bumps one
// global epoch; cache keys include it, so a change invalidates everything at once and nothing is ever
// served stale. Edits are rare next to reads, so the single-row epoch read is the whole cost of a hit.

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
export async function cached(db: DB, origin: string, parts: string[], build: () => Promise<Response>): Promise<Response> {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
  if (!cache) return build()
  const key = new Request(`${origin}/__cache/${await epoch(db)}/${parts.map(encodeURIComponent).join('/')}`)
  const hit = await cache.match(key)
  if (hit) {
    // The edge keeps it for a day; browsers get the response's own policy back.
    const out = new Response(hit.body, hit)
    out.headers.set('cache-control', hit.headers.get('x-client-cache-control') ?? 'no-cache')
    out.headers.delete('x-client-cache-control')
    return out
  }
  const res = await build()
  if (res.status === 200) {
    const stored = new Response(res.clone().body, res)
    stored.headers.set('x-client-cache-control', res.headers.get('cache-control') ?? 'no-cache')
    stored.headers.set('cache-control', `public, max-age=${TTL}`)
    await cache.put(key, stored)
  }
  return res
}
