import { Hono, type Context } from 'hono'
import { desc, eq, asc } from 'drizzle-orm'
import { ulid } from 'ulid'
import { getDb, type DB } from './db'
import * as t from './db/schema'
import { createAuth } from './auth'
import { canRegister, instanceInfo, readPrefs, updateInstance, updatePrefs, type Prefs } from './core/instance'
import {
  HttpError, backlinks, createPage, deletePage, getCollectionSchema, listRevisions, listTree, loadPage,
  loadRevision, movePage, pageTitles, parentCollection, rollback, rootOf, savePage, sealLatest,
} from './core/pages'
import { ROLES, readFloor, type Role, type Visibility } from '@/shared/model'
import { findViewCollection, queryView } from './core/collections'
import { backfillImageSizes, deleteFile, deleteOrphans, fileUsage, listFiles, listOrphans, renameFile, serveFile, sweep, uploadFile, type FileQuery } from './core/files'
import { listTrash, purgePage, restorePage } from './core/trash'
import { search } from './core/search'
import { importUrl, receiveUpload } from './core/ingest'
import { cmsCollection, cmsPage, cmsPages, cmsSearch, cmsSlug } from './core/cms'
import { importBundle, rematerializeAll } from './core/import'
import syntaxDoc from '../../docs/markdown-syntax.md?raw'
import { getAlias, releaseAlias, renderSharedPage, renderSitePage, renderSitemap, setAlias } from './site'
import { bumpEpoch, cached } from './cache'
import { withLive } from './live/notify'
import { handleMcp, handleV1, v1Catalog, v1OpenApi, type Ctx as OpsCtx } from './mcp'

interface Env {
  DB: D1Database
  FILES: R2Bucket
  ASSETS: Fetcher
  ANON_CMS_LIMIT: RateLimit
  LIVE: DurableObjectNamespace
  /** Cloudflare Images, for thumbnails. Optional: without it every file is served as uploaded. */
  IMAGES?: ImagesBinding
  BETTER_AUTH_SECRET: string
  DEV_IMPORT: string
  /** "true" lets the first visitor create the owner account while the instance has none. */
  ALLOW_REGISTER?: string
}

type Vars = { db: DB, userId: string }
type C = Context<{ Bindings: Env, Variables: Vars }>

const app = new Hono<{ Bindings: Env, Variables: Vars }>()

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message, ...(err.body as object ?? {}) }, err.status as 400)
  console.error(err)
  return c.json({ error: '服务器内部错误' }, 500)
})

app.use('*', async (c, next) => {
  c.set('db', getDb(c.env.DB))
  // Changes made while handling this request notify the live hub (see live/notify.ts).
  await withLive({ hub: c.env.LIVE, waitUntil: p => c.executionCtx.waitUntil(p) }, () => next())
})

app.on(['GET', 'POST'], '/api/auth/*', async c => {
  const signUp = new URL(c.req.url).pathname.startsWith('/api/auth/sign-up')
  return createAuth(c.var.db, c.env.BETTER_AUTH_SECRET, signUp && await canRegister(c.var.db, c.env.ALLOW_REGISTER)).handler(c.req.raw)
})
app.get('/api/instance', async c => c.json(await instanceInfo(c.var.db, c.env.ALLOW_REGISTER)))

app.get('/files/:id', c => serveFile(c.var.db, c.env.FILES, c.env.IMAGES, c.req.param('id'), Number(c.req.query('w')) || undefined))

// ---- CMS (public, token) ----

async function tokenHash(token: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function findToken(db: DB, token: string, ctx: { waitUntil(p: Promise<unknown>): void }) {
  const [row] = await db.select().from(t.apiToken).where(eq(t.apiToken.tokenHash, await tokenHash(token)))
  if (row) ctx.waitUntil(db.update(t.apiToken).set({ lastUsedAt: Date.now() }).where(eq(t.apiToken.id, row.id)))
  return row ?? null
}

// The CMS read model. Anonymous readers see public pages; a token reads what its role allows, limited to
// its workspace if bound. Responses are cached per reader class and carry the content epoch as an ETag.
type CmsVars = Vars & { floor: Visibility, tokenRoot: string | null, readerKey: string }
const cms = new Hono<{ Bindings: Env, Variables: CmsVars }>()
cms.use('*', async (c, next) => {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
  const row = token ? await findToken(c.var.db, token, c.executionCtx) : null
  if (token && !row) return c.json({ error: 'Invalid token' }, 401)
  if (!row) {
    // Anonymous reads are throttled per client; sites that integrate should use a token.
    const ip = c.req.header('cf-connecting-ip') ?? 'local'
    const { success } = await c.env.ANON_CMS_LIMIT.limit({ key: ip })
    if (!success) return c.json({ error: 'Too many anonymous requests; use an API token' }, 429, { 'retry-after': '60' })
  }
  c.set('floor', row ? readFloor(row.scope) : 'public')
  c.set('tokenRoot', row?.rootId ?? null)
  c.set('readerKey', `${row ? readFloor(row.scope) : 'public'}:${row?.rootId ?? '-'}`)
  await next()
})
const cmsScope = async (c: { var: { db: DB, tokenRoot: string | null } }, pageId: string) => {
  if (c.var.tokenRoot && await rootOf(c.var.db, pageId) !== c.var.tokenRoot) throw new HttpError(404, 'Not found')
}
const spaceScope = (c: { var: { tokenRoot: string | null } }, rootId: string) => {
  if (c.var.tokenRoot && rootId !== c.var.tokenRoot) throw new HttpError(404, 'Not found')
}
const cmsCached = (c: { var: { db: DB, readerKey: string }, req: { url: string, header(n: string): string | undefined } }, build: () => Promise<Response>) => {
  const url = new URL(c.req.url)
  return cached(c.var.db, url.origin, ['cms', c.var.readerKey, url.pathname + url.search], build, c.req.header('if-none-match'))
}
cms.get('/pages/:id', c => cmsCached(c, async () => {
  await cmsScope(c, c.req.param('id'))
  return c.json(await cmsPage(c.var.db, c.req.param('id'), new URL(c.req.url).origin, { html: c.req.query('html') === '1', ast: c.req.query('ast') === '1', floor: c.var.floor }))
}))
/** Opt-in paging (`limit` 1–500, `offset`); without `limit` the whole list comes back. */
const pagingOf = (c: { req: { query(n: string): string | undefined } }) => {
  const limit = Number(c.req.query('limit'))
  if (!limit) return undefined
  return { limit: Math.min(Math.max(Math.floor(limit), 1), 500), offset: Math.max(Math.floor(Number(c.req.query('offset')) || 0), 0) }
}
cms.get('/collections/:id', c => cmsCached(c, async () => {
  await cmsScope(c, c.req.param('id'))
  return c.json(await cmsCollection(c.var.db, c.req.param('id'), new URL(c.req.url).origin, c.var.floor, c.req.query('view') || undefined, pagingOf(c)))
}))
cms.get('/spaces/:rootId/slugs/:slug', c => cmsCached(c, async () => {
  spaceScope(c, c.req.param('rootId'))
  return c.json(await cmsSlug(c.var.db, c.req.param('rootId'), decodeURIComponent(c.req.param('slug')), c.var.floor))
}))
cms.get('/spaces/:rootId/search', c => cmsCached(c, async () => {
  spaceScope(c, c.req.param('rootId'))
  const q = (c.req.query('q') ?? '').trim()
  if (!q) throw new HttpError(400, 'Missing q')
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 20, 1), 50)
  const offset = Math.max(Number(c.req.query('offset')) || 0, 0)
  return c.json(await cmsSearch(c.var.db, c.req.param('rootId'), q, c.var.floor, limit, offset))
}))
cms.get('/spaces/:rootId/pages', c => cmsCached(c, async () => {
  spaceScope(c, c.req.param('rootId'))
  return c.json(await cmsPages(c.var.db, c.req.param('rootId'), c.var.floor, pagingOf(c)))
}))
app.route('/api/cms', cms)

// ---- MCP and /api/v1: one set of operations, permissions checked per operation by token role ----
async function opsContext(c: { req: { header(n: string): string | undefined, url: string }, var: { db: DB }, env: Env, executionCtx: { waitUntil(p: Promise<unknown>): void } }): Promise<OpsCtx | null> {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
  const row = token ? await findToken(c.var.db, token, c.executionCtx) : null
  if (!row) return null
  // Tokens act on behalf of the single owner; `source` keeps their revisions apart from the owner's own edits.
  const [owner] = await c.var.db.select({ id: t.user.id }).from(t.user).orderBy(asc(t.user.createdAt)).limit(1)
  return { db: c.var.db, userId: owner.id, source: `agent:${row.name}`, origin: new URL(c.req.url).origin, principal: { role: row.scope, rootId: row.rootId }, files: { bucket: c.env.FILES, secret: c.env.BETTER_AUTH_SECRET } }
}
app.all('/mcp', async c => {
  const ctx = await opsContext(c)
  if (!ctx) return c.json({ error: 'A valid API token is required' }, 401)
  return handleMcp(c.req.raw, ctx)
})
// ---- public site ----
// Revoking a share link bumps the epoch, so a cached share page dies with it.
app.get('/share/:token', c => cached(c.var.db, new URL(c.req.url).origin, ['share', c.req.param('token')], () => renderSharedPage(c.var.db, c.env.ASSETS, new URL(c.req.url), c.req.param('token'))))
app.get('/s/:space/sitemap.xml', c => cached(c.var.db, new URL(c.req.url).origin, ['sitemap', c.req.param('space')], () => renderSitemap(c.var.db, new URL(c.req.url), c.req.param('space'))))
app.get('/s/:space/:page?', c => cached(c.var.db, new URL(c.req.url).origin, ['site', new URL(c.req.url).pathname], () => renderSitePage(c.var.db, c.env.ASSETS, new URL(c.req.url), decodeURIComponent(c.req.param('space')), c.req.param('page') ? decodeURIComponent(c.req.param('page')!) : undefined)))

// Signed upload links from the create_upload tool; the ticket is the credential.
app.put('/api/uploads/:ticket', async c => {
  const f = await receiveUpload(c.var.db, c.env.FILES, c.env.BETTER_AUTH_SECRET, c.req.param('ticket'), c.req.raw)
  return c.json({ id: f.id, ref: `file:${f.id}`, name: f.name, mime: f.mime, size: f.size, width: f.width ?? null, height: f.height ?? null, url: `${new URL(c.req.url).origin}/files/${f.id}` })
})
app.get('/api/v1', c => c.json(v1Catalog(new URL(c.req.url).origin)))
app.get('/api/v1/openapi.json', c => c.json(v1OpenApi(new URL(c.req.url).origin)))
app.post('/api/v1/:op', async c => {
  const ctx = await opsContext(c)
  if (!ctx) return c.json({ error: 'A valid API token is required' }, 401)
  return handleV1(c.req.raw, ctx, c.req.param('op'))
})

// ---- admin (session) ----

const api = new Hono<{ Bindings: Env, Variables: Vars }>()
api.use('*', async (c, next) => {
  const session = await createAuth(c.var.db, c.env.BETTER_AUTH_SECRET).api.getSession({ headers: c.req.raw.headers })
  if (!session) return c.json({ error: '未登录' }, 401)
  c.set('userId', session.user.id)
  await next()
})

api.get('/me', async c => {
  const [u] = await c.var.db.select().from(t.user).where(eq(t.user.id, c.var.userId))
  return c.json({ id: u.id, name: u.name, email: u.email })
})

api.put('/instance', async c => {
  await updateInstance(c.var.db, await c.req.json<{ name?: string | null, icon?: string | null }>())
  return c.json(await instanceInfo(c.var.db, c.env.ALLOW_REGISTER))
})

api.get('/prefs', async c => c.json(await readPrefs(c.var.db)))
api.put('/prefs', async c => c.json(await updatePrefs(c.var.db, await c.req.json<Partial<Prefs>>())))

api.get('/tree', async c => c.json(await listTree(c.var.db)))

api.post('/pages', async c => {
  const body = await c.req.json<{ id?: string, parentId: string | null, kind: 'page' | 'collection', title?: string }>()
  // Clients may pick the id (ULID) so a new page can open before the server answers.
  if (body.id !== undefined) {
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(body.id)) throw new HttpError(400, '页面 id 格式不对')
    const [dup] = await c.var.db.select({ id: t.page.id }).from(t.page).where(eq(t.page.id, body.id))
    if (dup) throw new HttpError(409, '页面 id 已存在')
  }
  const id = await createPage(c.var.db, { id: body.id, userId: c.var.userId, parentId: body.parentId, kind: body.kind, title: body.title ?? '' })
  return c.json({ id })
})

async function pagePayload(c: C, id: string) {
  const db = c.var.db
  const loaded = await loadPage(db, id)
  const col = await parentCollection(db, loaded.page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  return { ...loaded, collection: col ? { id: col.id, title: col.title, schema } : null }
}

api.get('/pages/:id', async c => c.json(await pagePayload(c, c.req.param('id'))))

api.put('/pages/:id', async c => {
  const body = await c.req.json<{ base: Record<string, string>, slots: Record<string, unknown>, comment?: string, seal?: boolean }>()
  return c.json(await savePage(c.var.db, c.req.param('id'), { userId: c.var.userId, base: body.base, slots: body.slots, comment: body.comment, seal: body.seal }))
})
api.post('/pages/:id/seal', async c => c.json(await sealLatest(c.var.db, c.req.param('id'))))

api.post('/pages/:id/move', async c => {
  const body = await c.req.json<{ parentId: string | null, prevId?: string | null, nextId?: string | null }>()
  return c.json(await movePage(c.var.db, c.req.param('id'), body, c.var.userId))
})

api.delete('/pages/:id', async c => c.json({ deleted: await deletePage(c.var.db, c.req.param('id')) }))

api.get('/search', async c => c.json((await search(c.var.db, c.req.query('q') ?? '')).hits))

api.get('/pages/:id/shares', async c => c.json(await c.var.db.select().from(t.shareLink).where(eq(t.shareLink.pageId, c.req.param('id'))).orderBy(desc(t.shareLink.createdAt))))
api.post('/pages/:id/shares', async c => {
  const raw = new Uint8Array(18)
  crypto.getRandomValues(raw)
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_')
  await c.var.db.insert(t.shareLink).values({ token, pageId: c.req.param('id'), createdAt: Date.now() })
  await bumpEpoch(c.var.db)
  return c.json({ token })
})
api.delete('/shares/:token', async c => { await c.var.db.delete(t.shareLink).where(eq(t.shareLink.token, c.req.param('token'))); await bumpEpoch(c.var.db); return c.json({ ok: true }) })

api.get('/workspaces/:id/alias', async c => c.json(await getAlias(c.var.db, c.req.param('id'))))
api.put('/workspaces/:id/alias', async c => c.json(await setAlias(c.var.db, c.req.param('id'), (await c.req.json<{ alias: string }>()).alias ?? '')))
api.delete('/workspaces/:id/alias', async c => c.json(await releaseAlias(c.var.db, c.req.param('id'))))

// Live updates: the admin UI keeps a WebSocket to the hub and refetches on change messages.
api.get('/live', async c => {
  if (c.req.header('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
  return await c.env.LIVE.get(c.env.LIVE.idFromName('hub')).fetch(c.req.raw) as unknown as Response
})

api.get('/trash', async c => c.json(await listTrash(c.var.db)))
api.post('/trash/:id/restore', async c => c.json(await restorePage(c.var.db, c.req.param('id'), c.var.userId)))
api.delete('/trash/:id', async c => c.json(await purgePage(c.var.db, c.req.param('id'))))

api.get('/pages/:id/backlinks', async c => c.json(await backlinks(c.var.db, c.req.param('id'))))
api.get('/pages/:id/revisions', async c => c.json(await listRevisions(c.var.db, c.req.param('id'))))
api.get('/revisions/:id', async c => c.json(await loadRevision(c.var.db, c.req.param('id'))))
api.post('/pages/:id/rollback', async c => {
  const { revId } = await c.req.json<{ revId: string }>()
  return c.json(await rollback(c.var.db, c.req.param('id'), revId, c.var.userId))
})

api.post('/titles', async c => {
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json(await pageTitles(c.var.db, ids))
})

api.get('/collections/:id/rows', async c => c.json(await queryView(c.var.db, c.req.param('id'), c.req.query('view'), c.req.query('raw') === '1')))
api.get('/views/:id', async c => {
  const colId = await findViewCollection(c.var.db, c.req.param('id'))
  if (!colId) throw new HttpError(404, 'view 不存在')
  return c.json(await queryView(c.var.db, colId, c.req.param('id')))
})

api.post('/files', async c => {
  const form = await c.req.formData()
  const f = form.get('file')
  if (!f || typeof f === 'string') throw new HttpError(400, '缺少文件')
  return c.json(await uploadFile(c.var.db, c.env.FILES, await f.arrayBuffer(), f.name, f.type))
})
api.post('/files/import', async c => {
  const { url } = await c.req.json<{ url: string }>()
  return c.json(await importUrl(c.var.db, c.env.FILES, url))
})
api.post('/files/info', async c => {
  const { ids } = await c.req.json<{ ids: string[] }>()
  const out: Record<string, unknown> = {}
  for (const id of new Set(ids)) {
    const [row] = await c.var.db.select().from(t.file).where(eq(t.file.id, id))
    if (row) out[id] = row
  }
  return c.json(out)
})

api.get('/files', async c => {
  const q = c.req.query()
  return c.json(await listFiles(c.var.db, { q: q.q, kind: q.kind as FileQuery['kind'], sort: q.sort as FileQuery['sort'], offset: Number(q.offset ?? 0), limit: Math.min(200, Number(q.limit ?? 60)) }))
})
api.post('/files/backfill-sizes', async c => c.json(await backfillImageSizes(c.var.db, c.env.FILES, Math.min(50, Number((await c.req.json<{ limit?: number }>()).limit ?? 20)))))
api.get('/files/:id/usage', async c => c.json(await fileUsage(c.var.db, c.req.param('id'))))
api.patch('/files/:id', async c => c.json(await renameFile(c.var.db, c.req.param('id'), (await c.req.json<{ name: string }>()).name)))
api.delete('/files/:id', async c => c.json(await deleteFile(c.var.db, c.env.FILES, c.req.param('id'), c.req.query('force') === '1')))
api.get('/orphans', async c => c.json(await listOrphans(c.var.db)))
api.post('/orphans/sweep', async c => c.json(await sweep(c.var.db)))
api.post('/orphans/delete', async c => {
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json({ deleted: await deleteOrphans(c.var.db, c.env.FILES, ids) })
})

api.get('/tokens', async c => c.json(await c.var.db.select({ id: t.apiToken.id, name: t.apiToken.name, scope: t.apiToken.scope, rootId: t.apiToken.rootId, createdAt: t.apiToken.createdAt, lastUsedAt: t.apiToken.lastUsedAt }).from(t.apiToken).orderBy(desc(t.apiToken.createdAt))))
// Scope and workspace binding are validated the same way on create and edit.
async function tokenFields(db: DB, body: { name?: string, scope?: Role, rootId?: string | null }) {
  const role: Role = body.scope && (ROLES as readonly string[]).includes(body.scope) ? body.scope : 'public_reader'
  if (body.rootId) {
    const [root] = await db.select({ parentId: t.page.parentId }).from(t.page).where(eq(t.page.id, body.rootId))
    if (!root || root.parentId) throw new HttpError(400, '只能绑定到顶层页面（工作区）')
  }
  return { name: body.name?.trim() || '未命名', scope: role, rootId: body.rootId || null }
}
function newToken() {
  const raw = new Uint8Array(32)
  crypto.getRandomValues(raw)
  return 'sili_' + [...raw].map(b => b.toString(16).padStart(2, '0')).join('')
}
api.post('/tokens', async c => {
  const fields = await tokenFields(c.var.db, await c.req.json())
  const token = newToken()
  await c.var.db.insert(t.apiToken).values({ id: ulid(), ...fields, tokenHash: await tokenHash(token), createdAt: Date.now() })
  return c.json({ token })
})
api.patch('/tokens/:id', async c => {
  const fields = await tokenFields(c.var.db, await c.req.json())
  const [row] = await c.var.db.update(t.apiToken).set(fields).where(eq(t.apiToken.id, c.req.param('id'))).returning({ id: t.apiToken.id })
  if (!row) throw new HttpError(404, 'Not found')
  return c.json({ ok: true })
})
// Rotation replaces the secret in place: the old one stops working on the next request (lookups are not cached).
api.post('/tokens/:id/rotate', async c => {
  const token = newToken()
  const [row] = await c.var.db.update(t.apiToken).set({ tokenHash: await tokenHash(token) }).where(eq(t.apiToken.id, c.req.param('id'))).returning({ id: t.apiToken.id })
  if (!row) throw new HttpError(404, 'Not found')
  return c.json({ token })
})
api.delete('/tokens/:id', async c => {
  await c.var.db.delete(t.apiToken).where(eq(t.apiToken.id, c.req.param('id')))
  return c.json({ ok: true })
})

api.post('/dev/import', async c => {
  if (c.env.DEV_IMPORT !== '1') throw new HttpError(404, 'Not found')
  return c.json(await importBundle(c.var.db, c.env.FILES, c.var.userId, await c.req.json()))
})
// Rebuilds derived rows (search text, links, slugs) in batches; idempotent, run after index format changes.
api.post('/rematerialize', async c => {
  const { offset, limit } = await c.req.json<{ offset: number, limit: number }>()
  return c.json(await rematerializeAll(c.var.db, offset, limit))
})

// Body syntax reference as markdown, for people and agents alike (same file the editor's help shows).
app.get('/api/docs/syntax', c => c.text(syntaxDoc, 200, { 'content-type': 'text/markdown; charset=utf-8' }))

app.route('/api', api)

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env) {
    await sweep(getDb(env.DB))
  },
} satisfies ExportedHandler<Env>

export { LiveHub } from './live/hub'
