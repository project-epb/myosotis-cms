import { Hono, type Context, type MiddlewareHandler } from 'hono'
import { and, desc, eq } from 'drizzle-orm'
import { ulid } from 'ulid'
import { getDb, type DB } from './db'
import * as t from './db/schema'
import { CONTENT_SCOPE, createAuth, mcpResource } from './auth'
import { requireMcpAuth } from '@better-auth/mcp'
import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import { grantActor, jsonList, listConnections, revokeApp, saveGrant } from './oauth'
import { canRegister, instanceInfo, updateInstance } from './core/instance'
import { approve, codePolicy, codeStatus, instanceOwnerId, runnable, setTsxMode, stylesOn } from './core/code'
import { readPrefs, updatePrefs, type Prefs } from './core/prefs'
import {
  HttpError, backlinks, blockedFromCollection, convertToCollection, deletePage, getCollectionSchema, listRevisions, loadPage,
  loadRevision, madeBefore, makePage, movePage, rollback, savePage, sealLatest, sha1,
} from './core/pages'
import { NO_PAGE } from '@/shared/page-meta'
import { COMPONENT_TEMPLATE } from '@/shared/component-template'
import { CSS_TEMPLATE } from '@/shared/css-template'
import type { EmojiStyle } from '@/shared/emoji-style'
import { dropExt, fileRef } from '@/shared/file-ref'
import { SYS, TOKEN_CAPS, contentModelOf, fileUrl, isPageId, ownAccess, ownPublic, ownStyle, type BodyFont, type CollectionSchema, type MemberRole, type PropertyDef, type Props, type PropType, type SlotsPayload, type TokenCap, type WorkspaceCaps, type ViewDef, type ViewFilter, type ViewSort } from '@/shared/model'
import { listShares, liveShare, openShare, shareScope, sharesOf, sweepShares } from './core/share'
import { EDIT, FULL, VIEW, memberRole, pageLevel, pageReader, permitted, personReader, readerFor, workspaceOf, type Actor, type Reader } from './core/access'
import {
  assertRole, createWorkspace, getWorkspace, listMembers, listWorkspaces, releaseAlias, resolveWorkspace, setAlias, siteOf,
  updateSite, updateWorkspace, type SiteSettings, workspaceCss } from './core/workspaces'
import { findViewCollection, queryView, queryViews } from './core/collections'
import { readPoster, readPreviews } from './core/previews'
import { backfillImageSizes, deleteFile, deleteOrphans, fileUsage, filesInfo, largeFiles, listFiles, listOrphans, noteFace, notePoster, redoThumbs, renameFile, serveFile, servePoster, setFace, sweep, unseenFiles, uploadFile, type FileQuery } from './core/files'
import { logAction, recentChanges } from './core/log'
import { discardIfBlank, listTrash, purgePage, restorePage } from './core/trash'
import { search } from './core/search'
import { pageGraph } from './core/graph'
import { workspaceStats } from './core/stats'
import { ancestorChains, collectionEntries, recentEntries, treeEntries, treeList, type TreeListRequest } from './core/tree'
import { boot, openPage, pageExtra } from './core/open'
import { pageCards } from './core/page-text'
import { importUrl, receiveUpload } from './core/ingest'
import { CMS_MAX, CMS_PAGE, type ExtraCriteria, cmsChildren, cmsCollection, cmsPage, cmsPages, cmsSearch, cmsSlug, cmsMeta } from './core/cms'
import { convertProperty, convertValues } from './core/convert'
import { importCheck, importFinish, importPages, rematerializeAll, type ImportPage } from './core/import'
import { SYNTAX, SYNTAX_TOPICS } from '@/shared/syntax'
import { openPreview, previewCovers } from './core/preview'
import { publicPath, renderNotFound, renderPreview, renderSharedPage, renderSitePage, renderSitemap } from './site'
import { bumpEpoch, bumpSharedEpoch, cached, setDeployment, type Scope } from './cache'
import { notifyChange, withLive } from './live/notify'
import { bodyUntouched, roomStub } from './live/rooms'
import { copyBatch, exportPages, isCopyable, planCopy, startCopy, undoCopy, type CopyTo } from './core/copy'
import { ReadOnlyError, WriteGuard, assertWritable, guardBucket, guardD1, readOnlyOf, type ReadOnlyEnv } from './core/read-only'
import { READ_ONLY_HEADER, readOnlyToHeader, type ReadOnly } from '@/shared/read-only'
import { BUILD, BUILD_HEADER } from '@/shared/build'
import { handleMcp, handleV1, v1Catalog, v1OpenApi, type Ctx as OpsCtx } from './mcp'

interface Env extends ReadOnlyEnv {
  DB: D1Database
  FILES: R2Bucket
  ASSETS: Fetcher
  ANON_CMS_LIMIT: RateLimit
  /** What components ask for as a visitor: looser, since one page may hold many. */
  ANON_COMPONENT_LIMIT: RateLimit
  LIVE: DurableObjectNamespace
  /** One Yjs room per page body (live/room.ts). */
  ROOMS: DurableObjectNamespace
  /** Cloudflare Images, for thumbnails. Optional: without it every file is served as uploaded. */
  IMAGES?: ImagesBinding
  BETTER_AUTH_SECRET: string
  /** "true" lets the first visitor create the owner account while the instance has none. */
  ALLOW_REGISTER?: string
  /** A GitHub OAuth App's credentials; without both, GitHub sign-in is hidden. */
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  /** Runs the type checker for agents (core/type-check.ts). Only in builds made with AGENT_TYPE_CHECK=1. */
  LOADER?: WorkerLoader
  /** This deployment's version; part of every public cache key. */
  CF_VERSION_METADATA?: WorkerVersionMetadata
  /** off | review | dangerously-full-access; the instance setting overrides it (core/code.ts). */
  TSX_MODE?: string
  /** "true" runs no user code anywhere; nothing overrides it. */
  SAFE_MODE?: string
  ENABLE_CSS_PAGES?: string
  /** "true" signs the browser in as the instance owner without credentials. The dev server only. */
  DEBUG_ONLY_NOAUTH_LOGIN?: string
}

/** `db` and `files` refuse writes while read-only (core/read-only.ts); `env.DB` and `env.FILES` do not and are only for making these. */
type Vars = { db: DB, files: R2Bucket, guard: WriteGuard, userId: string }
type C = Context<{ Bindings: Env, Variables: Vars }>

const app = new Hono<{ Bindings: Env, Variables: Vars }>()

/** The D1 binding, counting the statements it prepares (a batch counts each of its statements). */
function countingD1(d1: D1Database) {
  const stats = { queries: 0 }
  const db = new Proxy(d1, {
    get(target, prop) {
      if (prop === 'prepare') return (query: string) => { stats.queries++; return target.prepare(query) }
      const v = Reflect.get(target, prop, target)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  return { db, stats }
}

const refused = (state: ReadOnly) => {
  const e = new ReadOnlyError(state)
  return Response.json({ error: e.message, ...(e.body as object) }, { status: 503, headers: { 'retry-after': '300' } })
}

app.onError((err, c) => {
  if (c.var.guard?.refused) return refused(c.var.guard.state!)
  if (err instanceof HttpError) return c.json({ error: err.message, ...(err.body as object ?? {}) }, err.status as 400)
  console.error(err)
  return c.json({ error: '服务器内部错误' }, 500)
})

app.use('*', async (c, next) => {
  // Myosotis registers no service worker. Refusing every script fetched for one keeps user code (TSX, or an
  // uploaded .js file served with its own type) from installing one that outlives safe mode.
  if (c.req.header('service-worker') === 'script') return c.text('', 403)
  const started = Date.now()
  const d1 = countingD1(c.env.DB)
  const guard = new WriteGuard(c.env)
  c.set('guard', guard)
  c.set('db', getDb(guardD1(d1.db, guard)))
  c.set('files', guardBucket(c.env.FILES, guard))
  setDeployment(c.env.CF_VERSION_METADATA?.id)
  // Changes made while handling this request notify the live hub (see live/notify.ts).
  await withLive({ hub: c.env.LIVE, rooms: c.env.ROOMS, waitUntil: p => c.executionCtx.waitUntil(p) }, () => next())
  // Where a slow request spends its time: on the wire, or in round trips to D1 (Workers Logs keep the line).
  const ms = Date.now() - started
  const path = new URL(c.req.url).pathname
  // Not on a 404: how many queries it took tells a page that is not public from one that does not exist.
  if (c.res.status !== 404) try { c.res.headers.set('server-timing', `app;dur=${ms}, d1;desc="${d1.stats.queries} queries"`) } catch { /* immutable */ }
  if (path === '/mcp' || path.startsWith('/api/v1/')) console.log(JSON.stringify({ timing: path, ms, queries: d1.stats.queries, colo: (c.req.raw as { cf?: { colo?: string } }).cf?.colo }))
  // Lets a page built before the last deploy notice it (client/build.ts). Upgrades and proxied responses
  // carry immutable headers; those simply go without.
  if (new URL(c.req.url).pathname.startsWith('/api/')) try {
    c.res.headers.set(BUILD_HEADER, BUILD)
    if (guard.state) c.res.headers.set(READ_ONLY_HEADER, readOnlyToHeader(guard.state))
  } catch { /* immutable */ }
})

type AuthC = { req: { url: string }, env: Env, var: { db: DB, files: R2Bucket } }
const github = (env: Env) => env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } : undefined
const authFor = (c: AuthC, allowSignUp = false) =>
  createAuth(c.var.db, { readOnly: !!readOnlyOf(c.env), secret: c.env.BETTER_AUTH_SECRET, origin: new URL(c.req.url).origin, allowSignUp, github: github(c.env), devLogin: c.env.DEBUG_ONLY_NOAUTH_LOGIN === 'true' ? () => instanceOwnerId(c.var.db) : undefined })

app.on(['GET', 'POST', 'PATCH', 'DELETE'], '/api/auth/*', async c => {
  const path = new URL(c.req.url).pathname
  if (c.var.guard.state && c.req.method !== 'GET') return refusedAuth(c, c.var.guard.state)
  // Accounts are made by email sign-up and by an unlinked GitHub account coming back from GitHub.
  const creates = path.startsWith('/api/auth/sign-up') || path.startsWith('/api/auth/callback/')
  const res = await authFor(c, creates && await canRegister(c.var.db, c.env.ALLOW_REGISTER)).handler(c.req.raw)
  return c.var.guard.refused ? refusedAuth(c, c.var.guard.state!) : res
})
function refusedAuth(c: C, state: ReadOnly) {
  // A person coming back from GitHub, or sent here by an app, gets a page that explains.
  if (c.req.method === 'GET' && c.req.header('sec-fetch-mode') === 'navigate') return c.redirect('/login')
  const e = new ReadOnlyError(state), path = new URL(c.req.url).pathname
  // OAuth clients drop their tokens on most errors; this one is the standard's "try again later". better-auth's own
  // client shows `message`.
  const oauth = path.startsWith('/api/auth/oauth2/') || path.startsWith('/api/auth/mcp/')
  const body = { error: e.message, message: e.message, ...(e.body as object), ...(oauth ? { error: 'temporarily_unavailable', error_description: e.message } : {}) }
  return Response.json(body, { status: 503, headers: { 'retry-after': '300' } })
}
// OAuth and MCP discovery documents sit at the root, outside /api/auth; the provider plugins answer them in the handler.
app.on(['GET', 'HEAD'], '/.well-known/*', c => authFor(c).handler(c.req.raw))
app.get('/api/instance', async c => c.json({ ...await instanceInfo(c.var.db, c.env.ALLOW_REGISTER, !!github(c.env)), code: await codePolicy(c.var.db, c.env), css: stylesOn(c.env) }))

// What the component runtime may execute (core/code.ts), for whoever asks: the signed-in reader of the page's
// workspace, else an anonymous one. `share` is a share link's token and `at` the page looked at through it: its holders
// all read the same, signed in or not, so whoever made the link sees what the others get.
// `preview` is a preview ticket, covering its page and what that is made of; anything else is read as a visitor.
async function runtimeReader(c: C, pageId: string, what: 'code' | 'query', session: Session): Promise<{ reader: Reader, preview?: boolean }> {
  const ticket = c.req.query('preview')
  if (ticket) {
    const p = await openPreview(c.var.db, c.env.BETTER_AUTH_SECRET, ticket)
    if (await previewCovers(c.var.db, p.reader, p.pageId, pageId, what)) return { reader: p.reader, preview: true }
  }
  const ws = await workspaceOf(c.var.db, pageId)
  if (!ws) throw new HttpError(404, '页面不存在')
  const share = c.req.query('share') && !ticket ? await openShare(c.var.db, c.req.query('share')!, c.req.query('at')) : null
  if (share) return { reader: share.reader.workspaceId === ws && await share.covers(pageId, what) ? share.reader : await readerFor(c.var.db, { kind: 'anon' }, ws) }
  if (session && !ticket) {
    const member = await c.var.db.select({ role: t.workspaceMember.role }).from(t.workspaceMember)
      .where(and(eq(t.workspaceMember.workspaceId, ws), eq(t.workspaceMember.userId, session.user.id)))
    if (member.length) return { reader: await readerFor(c.var.db, { kind: 'user', userId: session.user.id }, ws) }
  }
  return { reader: await readerFor(c.var.db, { kind: 'anon' }, ws) }
}
type Session = Awaited<ReturnType<typeof sessionOf>>
/** The signed-in session, without a lookup for a request that carries no cookie. */
const sessionOf = async (c: C) => c.req.header('cookie') ? authFor(c).api.getSession({ headers: c.req.raw.headers }).catch(() => null) : null
/**
 * Answers a component's request. A plain visitor's answer is the same for every visitor, so it is cached until the
 * content epoch moves. Signed-in readers, share links and previews each see their own: never stored anywhere.
 * `id` is the page asked about; `key` is what else the answer depends on, already normalized: the address as sent would let a stray parameter miss.
 */
async function forComponent(c: C, id: string, key: string[], build: (session: Session) => Promise<unknown>): Promise<Response> {
  const session = await sessionOf(c)
  if (!session) {
    const { success } = await c.env.ANON_COMPONENT_LIMIT.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' })
    if (!success) return c.json({ error: '请求太频繁，请稍后再试' }, 429, { 'retry-after': '60' })
  }
  if (session || c.req.query('share') || c.req.query('preview')) return c.json(await build(session), 200, { 'cache-control': 'no-store' })
  return cached(c.var.db, new URL(c.req.url).origin, { page: id }, ['component', id, ...key], async () => c.json(await build(null), 200, { 'cache-control': 'no-cache' }), c.req.header('if-none-match'))
}
// Components also run on other sites and in sandboxed previews. `*` without allow-credentials: a browser never hands
// another origin an answer made with a cookie, so those read as a visitor, or by their preview ticket.
const anyOrigin: MiddlewareHandler = async (c, next) => { await next(); c.res.headers.set('access-control-allow-origin', '*') }
app.use('/api/code/*', anyOrigin)
app.use('/api/query/*', anyOrigin)
app.use('/api/meta/*', anyOrigin)
app.get('/api/code/:id', c => {
  const id = c.req.param('id')
  return forComponent(c, id, ['code'], async session => {
    const { reader, preview } = await runtimeReader(c, id, 'code', session)
    return runnable(c.var.db, c.env, reader, id, new URL(c.req.url).origin, preview)
  })
})
// What components know of a page (`usePage`). One the reader may not see answers as if it did not exist, so nobody
// learns which private pages there are.
app.get('/api/meta/:id', c => {
  const id = c.req.param('id')
  return forComponent(c, id, ['meta'], async session => {
    try {
      const { reader } = await runtimeReader(c, id, 'code', session)
      return await cmsMeta(c.var.db, reader, id, new URL(c.req.url).origin)
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return NO_PAGE
      throw e
    }
  })
})
// `myo:query`: a collection's members filtered, sorted and sliced on the server for the same reader.
app.get('/api/query/:id', async c => {
  const id = c.req.param('id')
  let q: { view?: string, where?: ExtraCriteria['where'], sort?: ExtraCriteria['sort'], limit?: number, offset?: number }
  // There and back once more: a number too big for JSON (1e400) is Infinity here but null in the cache key below, and
  // the query run must be the one the key names.
  try { q = JSON.parse(JSON.stringify(JSON.parse(c.req.query('q') || '{}'))) } catch { throw new HttpError(400, '查询格式不对') }
  const paging = { limit: Math.min(Math.max(Math.floor(Number(q.limit)) || 10, 1), 50), offset: Math.max(Math.floor(Number(q.offset)) || 0, 0) }
  if (!Array.isArray(q.where ?? []) || !Array.isArray(q.sort ?? [])) throw new HttpError(400, '查询格式不对')
  const view = q.view || undefined, extra = { where: q.where ?? [], sort: q.sort ?? [] }
  // Hashed: the conditions may be long, and a cache key is an address.
  return forComponent(c, id, ['query', await sha1(JSON.stringify([view, extra.where, extra.sort, paging.limit, paging.offset]))], async session => {
    const { reader } = await runtimeReader(c, id, 'query', session)
    const data = await cmsCollection(c.var.db, reader, id, new URL(c.req.url).origin, view, paging, extra)
    return { total: data.total, rows: data.pages }
  })
})

// Fonts load only with this, and a sandboxed preview is an origin of its own. Nothing is given away: files are served to
// anyone who has their address.
app.use('/files/*', anyOrigin)
app.get('/files/:id', c => {
  const id = dropExt(c.req.param('id'))
  if (c.req.query('poster')) return servePoster(c.var.db, c.var.files, id)
  return serveFile(c.var.db, c.var.files, c.env.IMAGES, !!c.var.guard.state, id, Number(c.req.query('w')) || undefined, c.req.header('range'), c.req.header('if-none-match'))
})

// ---- tokens ----

async function tokenHash(token: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function findToken(db: DB, token: string, readOnly: boolean, ctx: { waitUntil(p: Promise<unknown>): void }) {
  const [row] = await db.select().from(t.apiToken).where(eq(t.apiToken.tokenHash, await tokenHash(token)))
  if (row && !readOnly) ctx.waitUntil(db.update(t.apiToken).set({ lastUsedAt: Date.now() }).where(eq(t.apiToken.id, row.id)))
  return row ?? null
}

const tokenActor = (row: typeof t.apiToken.$inferSelect) =>
  ({ kind: 'token', userId: row.userId, workspaceIds: row.pageId ? null : row.workspaceIds, cap: row.cap, workspaceCaps: row.workspaceCaps, pageId: row.pageId, name: row.name }) satisfies Actor

// ---- CMS (public, token) ----

// The CMS read model. Anonymous readers see public pages; a token reads what its level and its creator's
// access allow inside its workspace. Responses are cached per reader and carry the content epoch as an ETag.
type CmsVars = Vars & { actor: Actor, readerKey: string }
const cms = new Hono<{ Bindings: Env, Variables: CmsVars }>()
cms.use('*', async (c, next) => {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
  const row = token ? await findToken(c.var.db, token, !!readOnlyOf(c.env), c.executionCtx) : null
  if (token && !row) return c.json({ error: 'Invalid token' }, 401)
  if (!row) {
    // Anonymous reads are throttled per client; sites that integrate should use a token.
    const ip = c.req.header('cf-connecting-ip') ?? 'local'
    const { success } = await c.env.ANON_CMS_LIMIT.limit({ key: ip })
    if (!success) return c.json({ error: 'Too many anonymous requests; use an API token' }, 429, { 'retry-after': '60' })
  }
  c.set('actor', row ? tokenActor(row) : { kind: 'anon' })
  // Per token, not per level: what a token reads also depends on its creator and connected page.
  c.set('readerKey', row ? `token:${row.id}` : 'anon')
  await next()
})
type CmsC = { var: { db: DB, actor: Actor } }
/** The reader for the workspace a page lives in; 404 when the page does not exist. */
async function pageReaderOf(c: CmsC, pageId: string) {
  const ws = await workspaceOf(c.var.db, pageId)
  if (!ws) throw new HttpError(404, 'Not found')
  return readerFor(c.var.db, c.var.actor, ws)
}
async function spaceReaderOf(c: CmsC, seg: string) {
  const ws = await resolveWorkspace(c.var.db, seg)
  if (!ws) throw new HttpError(404, 'Not found')
  return readerFor(c.var.db, c.var.actor, ws.id)
}
const cmsCached = (c: { var: { db: DB, readerKey: string }, req: { url: string, header(n: string): string | undefined } }, scope: Scope, build: () => Promise<Response>) => {
  const url = new URL(c.req.url)
  return cached(c.var.db, url.origin, scope, ['cms', c.var.readerKey, url.pathname + url.search], build, c.req.header('if-none-match'))
}
cms.get('/pages/:id', c => cmsCached(c, { page: c.req.param('id') }, async () => {
  const r = await pageReaderOf(c, c.req.param('id'))
  return c.json(await cmsPage(c.var.db, r, c.req.param('id'), new URL(c.req.url).origin, { html: c.req.query('html') === '1', ast: c.req.query('ast') === '1', expand: c.req.query('expand') !== '0', noStyles: !stylesOn(c.env), scopedStyles: true }))
}))
/** Every CMS list comes a slice at a time: `limit` 1–CMS_MAX (default CMS_PAGE), `offset`. */
const pagingOf = (c: { req: { query(n: string): string | undefined } }) => ({
  limit: Math.min(Math.max(Math.floor(Number(c.req.query('limit')) || CMS_PAGE), 1), CMS_MAX),
  offset: Math.max(Math.floor(Number(c.req.query('offset')) || 0), 0),
})
cms.get('/pages/:id/children', c => cmsCached(c, { page: c.req.param('id') }, async () => {
  const r = await pageReaderOf(c, c.req.param('id'))
  if (!(await permitted(c.var.db, r, [c.req.param('id')])).has(c.req.param('id'))) throw new HttpError(404, 'Not found')
  return c.json(await cmsChildren(c.var.db, r, c.req.param('id'), pagingOf(c)))
}))
cms.get('/collections/:id', c => cmsCached(c, { page: c.req.param('id') }, async () => {
  const r = await pageReaderOf(c, c.req.param('id'))
  return c.json(await cmsCollection(c.var.db, r, c.req.param('id'), new URL(c.req.url).origin, c.req.query('view') || undefined, pagingOf(c)))
}))
cms.get('/spaces/:ws/slugs/:slug', c => cmsCached(c, { space: c.req.param('ws') }, async () => {
  const r = await spaceReaderOf(c, c.req.param('ws'))
  return c.json(await cmsSlug(c.var.db, r, decodeURIComponent(c.req.param('slug'))))
}))
cms.get('/spaces/:ws/search', c => cmsCached(c, { space: c.req.param('ws') }, async () => {
  const r = await spaceReaderOf(c, c.req.param('ws'))
  const q = (c.req.query('q') ?? '').trim()
  if (!q) throw new HttpError(400, 'Missing q')
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 20, 1), 50)
  const offset = Math.max(Number(c.req.query('offset')) || 0, 0)
  return c.json(await cmsSearch(c.var.db, r, q, limit, offset))
}))
cms.get('/spaces/:ws/pages', c => cmsCached(c, { space: c.req.param('ws') }, async () => {
  const r = await spaceReaderOf(c, c.req.param('ws'))
  return c.json(await cmsPages(c.var.db, r, pagingOf(c)))
}))
app.route('/api/cms', cms)

// ---- MCP and /api/v1: one set of operations, permissions checked per operation ----
type OpsC = AuthC & { req: { header(n: string): string | undefined, raw: Request }, executionCtx: { waitUntil(p: Promise<unknown>): void } }
const opsCtx = (c: OpsC, actor: Extract<Actor, { kind: 'token' }>): OpsCtx =>
  // `source` keeps a token's or app's revisions apart from the person's own edits.
  ({ db: c.var.db, userId: actor.userId, source: `agent:${actor.name}`, origin: new URL(c.req.url).origin, actor, files: { bucket: c.var.files, secret: c.env.BETTER_AUTH_SECRET }, env: c.env })
/**
 * Runs an operation for an API token or an OAuth access token with the `content` scope. Without either, the answer
 * is a 401 whose WWW-Authenticate points MCP clients at the protected resource metadata, which starts OAuth.
 */
async function withOps(c: OpsC, run: (req: Request, ctx: OpsCtx) => Promise<Response>): Promise<Response> {
  const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '')
  const row = token ? await findToken(c.var.db, token, !!readOnlyOf(c.env), c.executionCtx) : null
  if (row) return run(c.req.raw, opsCtx(c, tokenActor(row)))
  const resource = mcpResource(new URL(c.req.url).origin)
  return requireMcpAuth(authFor(c), async (req, claims) => {
    const actor = typeof claims.sub === 'string' && typeof claims.azp === 'string' && typeof claims.iat === 'number'
      ? await grantActor(c.var.db, claims.sub, claims.azp, claims.iat, { waitUntil: p => c.executionCtx.waitUntil(p), readOnly: !!readOnlyOf(c.env) }) : null
    // Revoked: the token is still a valid JWT, but the grant behind it is gone.
    if (!actor) return Response.json({ error: '授权已撤销，请重新连接' }, { status: 401, headers: { 'www-authenticate': `Bearer error="invalid_token", resource_metadata="${new URL(c.req.url).origin}/.well-known/oauth-protected-resource/mcp"` } })
    return run(req, opsCtx(c, actor))
    // MCP clients ask for the scopes the 401 names; without offline_access they get no refresh token and would have
    // the person authorize again every hour.
  }, { resource, requiredScopes: [CONTENT_SCOPE], challengeScopes: [CONTENT_SCOPE, 'offline_access'] })(c.req.raw)
}
app.all('/mcp', c => withOps(c, handleMcp))
// ---- public site ----
const siteNotFound = (c: C, space?: string) => renderNotFound(c.var.db, c.env.ASSETS, new URL(c.req.url), space, stylesOn(c.env))
/** People open these addresses: a page that is not there gets the site's 404 page, not the API's JSON. */
const orNotFound = (c: C, space: string | undefined, build: () => Promise<Response>) =>
  build().catch(e => { if (e instanceof HttpError && e.status === 404) return siteNotFound(c, space); throw e })
// Changing or revoking a share link bumps the epoch, so its cached pages die with it.
app.get('/share/:token/:page?', c => orNotFound(c, undefined, () => cached(c.var.db, new URL(c.req.url).origin, { share: c.req.param('token') }, ['share', c.req.param('token'), c.req.param('page') ?? '', new URL(c.req.url).searchParams.get('page') ?? ''], () => renderSharedPage(c.var.db, c.env.ASSETS, new URL(c.req.url), c.req.param('token'), c.req.param('page'), c.env.SAFE_MODE === 'true', stylesOn(c.env)), c.req.header('if-none-match'))))
app.get('/preview/:ticket', c => renderPreview(c.var.db, c.env.ASSETS, new URL(c.req.url), c.req.param('ticket'), c.env))
app.get('/s/:space/sitemap.xml', c => cached(c.var.db, new URL(c.req.url).origin, { space: c.req.param('space') }, ['sitemap', c.req.param('space')], () => renderSitemap(c.var.db, new URL(c.req.url), c.req.param('space')), c.req.header('if-none-match')))
// ?page=N turns the pages of a collection's rows or of a page's children; any other query string is ignored and shares the cache entry.
app.get('/s/:space/:page?', c => orNotFound(c, c.req.param('space'), () => cached(c.var.db, new URL(c.req.url).origin, { space: c.req.param('space') }, ['site', new URL(c.req.url).pathname, new URL(c.req.url).searchParams.get('page') ?? ''], () => renderSitePage(c.var.db, c.env.ASSETS, new URL(c.req.url), c.req.param('space'), c.req.param('page'), c.env.SAFE_MODE === 'true', stylesOn(c.env)), c.req.header('if-none-match'))))
// A slug holds no slash, so one at the end says nothing: the address goes on without it, whether or not there is a page.
app.get('/s/:space/*', async c => {
  const url = new URL(c.req.url), path = url.pathname.replace(/\/+$/, '')
  if (path === url.pathname) return siteNotFound(c, c.req.param('space'))
  c.header('cache-control', 'no-cache')
  return c.redirect(path + url.search, 301)
})
app.get('/s/*', c => siteNotFound(c))

// Signed upload links from the create_uploads tool; the ticket is the credential.
app.put('/api/uploads/:ticket', async c => {
  assertWritable(c.env)
  const f = await receiveUpload(c.var.db, c.var.files, c.env.BETTER_AUTH_SECRET, c.req.param('ticket'), c.req.raw)
  return c.json({ id: f.id, ref: fileRef(f), name: f.name, mime: f.mime, size: f.size, width: f.width ?? null, height: f.height ?? null, url: fileUrl(f.id, undefined, new URL(c.req.url).origin) })
})
app.get('/api/v1', c => c.json(v1Catalog(new URL(c.req.url).origin, c.env)))
app.get('/api/v1/openapi.json', c => c.json(v1OpenApi(new URL(c.req.url).origin, c.env)))
// An API console over the OpenAPI document: Swagger UI from a CDN, nothing bundled. The token typed into
// "Authorize" stays in this browser's localStorage. Requests run against this instance's own data, so the page
// says so in a bar that stays in view.
app.get('/api/v1/docs', c => c.html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Myosotis API</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
<style>body{margin:0}.live{position:sticky;top:0;z-index:10;padding:10px 20px;background:#fff4d6;border-bottom:1px solid #e8c878;color:#4a3500;font:14px/1.6 system-ui,sans-serif}.live p{max-width:1420px;margin:0 auto}</style></head>
<body><div class="live" role="note"><p lang="zh-CN"><strong>这里操作的是真实数据。</strong>点 Execute 会立即执行，写入和删除都会生效。只想试试的话，请用只读的 Token。</p>
<p><strong>This is live data.</strong> Execute runs the operation for real, writes and deletions included. To look around safely, use a read-only token.</p></div>
<div id="ui"></div><script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#ui', persistAuthorization: true, tryItOutEnabled: true, deepLinking: true })</script>
</body></html>`))
app.post('/api/v1/:op', c => withOps(c, (req, ctx) => handleV1(req, ctx, c.req.param('op'))))

// ---- admin (session) ----

const api = new Hono<{ Bindings: Env, Variables: Vars }>()
api.use('*', async (c, next) => {
  // Session cookies are SameSite=Lax, which another subdomain of the same site still sends: a write must come
  // from this origin's own pages. Hono parses JSON whatever the content-type, so a text/plain form post would
  // otherwise get through without a preflight. Browsers always send Origin on POST/PUT/PATCH/DELETE.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== new URL(c.req.url).origin) {
    return c.json({ error: '请求来源不对' }, 403)
  }
  const session = await authFor(c).api.getSession({ headers: c.req.raw.headers })
  if (!session) return c.json({ error: '未登录' }, 401)
  c.set('userId', session.user.id)
  await next()
})

/** The signed-in person in a workspace they belong to; 404 for anyone else. */
async function wsReader(c: C, wsId: string, roles: MemberRole[] = ['owner', 'member', 'guest']) {
  return personReader(wsId, c.var.userId, await assertRole(c.var.db, wsId, c.var.userId, roles))
}
/** The signed-in person's reader for a page's workspace, after checking they have at least `need` on it. */
async function requirePage(c: C, pageId: string, need: number) {
  const found = await pageReader(c.var.db, c.var.userId, pageId)
  if (!found || found.level < VIEW) throw new HttpError(404, '页面不存在')
  if (found.level < need) throw new HttpError(403, need >= FULL ? '需要完全访问权限' : '没有编辑权限')
  return found
}
/** The first account runs the instance: its name, icon and maintenance. */
async function requireInstanceOwner(c: C) {
  if (await instanceOwnerId(c.var.db) !== c.var.userId) throw new HttpError(403, '只有实例所有者可以修改')
}

/** Everything the admin shell needs to start, in one answer (spec: 2026-12-24-page-load). */
api.get('/boot', async c => c.json(await boot(c.var.db, c.env, c.var.userId, { ws: c.req.query('ws'), page: c.req.query('page') }, !!github(c.env))))

api.get('/me', async c => {
  const [u] = await c.var.db.select().from(t.user).where(eq(t.user.id, c.var.userId))
  return c.json({ id: u.id, name: u.name, email: u.email, instanceOwner: await instanceOwnerId(c.var.db) === u.id })
})

api.put('/instance', async c => {
  await requireInstanceOwner(c)
  await updateInstance(c.var.db, await c.req.json<{ name?: string | null, icon?: string | null }>())
  return c.json(await instanceInfo(c.var.db, c.env.ALLOW_REGISTER, !!github(c.env)))
})

// TSX_MODE decides whether code runs with everyone's session: a fresh sign-in, not a borrowed session, may change it.
const FRESH_MS = 5 * 60_000
api.put('/instance/tsx-mode', async c => {
  await requireInstanceOwner(c)
  const session = await authFor(c).api.getSession({ headers: c.req.raw.headers })
  if (!session || Date.now() - new Date(session.session.createdAt).getTime() > FRESH_MS) {
    return c.json({ error: '请重新验证身份', code: 'SESSION_NOT_FRESH' }, 403)
  }
  await setTsxMode(c.var.db, (await c.req.json<{ mode: string | null }>()).mode)
  return c.json(await codePolicy(c.var.db, c.env))
})

api.get('/prefs', async c => c.json(await readPrefs(c.var.db, c.var.userId)))
api.put('/prefs', async c => c.json(await updatePrefs(c.var.db, c.var.userId, await c.req.json<Partial<Prefs>>())))

// ---- workspaces ----

api.get('/workspaces', async c => c.json(await listWorkspaces(c.var.db, c.var.userId)))
api.post('/workspaces', async c => c.json({ id: await createWorkspace(c.var.db, c.var.userId, (await c.req.json<{ name?: string }>()).name ?? '') }))
api.get('/workspaces/:ws', async c => {
  const role = await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner', 'member', 'guest'])
  const ws = (await getWorkspace(c.var.db, c.req.param('ws')))!
  return c.json({ id: ws.id, name: ws.name, icon: ws.icon, alias: ws.alias, font: ws.font, mentionIcons: ws.mentionIcons, emojiStyle: ws.emojiStyle, cssPageId: ws.cssPageId, keepExif: ws.keepExif, site: siteOf(ws), role })
})
// Readable by every member whatever the style page's own access: choosing it as the global CSS publishes it.
api.get('/workspaces/:ws/css', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner', 'member', 'guest'])
  const ws = (await getWorkspace(c.var.db, c.req.param('ws')))!
  return c.json({ css: stylesOn(c.env) ? await workspaceCss(c.var.db, ws) : null })
})
api.patch('/workspaces/:ws', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner'])
  return c.json(await updateWorkspace(c.var.db, c.req.param('ws'), await c.req.json<{ name?: string, icon?: string | null, font?: BodyFont, mentionIcons?: boolean, emojiStyle?: EmojiStyle, cssPageId?: string | null, keepExif?: boolean }>()))
})
api.put('/workspaces/:ws/site', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner'])
  return c.json(await updateSite(c.var.db, c.req.param('ws'), await c.req.json<SiteSettings>()))
})
api.put('/workspaces/:ws/alias', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner'])
  return c.json(await setAlias(c.var.db, c.req.param('ws'), (await c.req.json<{ alias: string }>()).alias ?? ''))
})
api.delete('/workspaces/:ws/alias', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner'])
  return c.json(await releaseAlias(c.var.db, c.req.param('ws')))
})
api.get('/workspaces/:ws/members', async c => {
  await assertRole(c.var.db, c.req.param('ws'), c.var.userId, ['owner', 'member'])
  return c.json(await listMembers(c.var.db, c.req.param('ws')))
})

// The sidebar tree, one parent's children per list; several lists in one request (the top level and every
// expanded page when the admin opens).
api.post('/workspaces/:ws/tree', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const { lists } = await c.req.json<{ lists: TreeListRequest[] }>()
  if (!Array.isArray(lists) || lists.length > 100) throw new HttpError(400, '列表数量不对')
  return c.json({ lists: await Promise.all(lists.map(l => treeList(c.var.db, r, l))) })
})
/** Tree entries by id, for titles, icons and places (mentions, relations, settings); pages the reader may not see are left out. */
api.post('/workspaces/:ws/pages', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const { ids } = await c.req.json<{ ids: string[] }>()
  if (!Array.isArray(ids) || ids.length > 500) throw new HttpError(400, 'id 数量不对')
  return c.json(await treeEntries(c.var.db, r, ids))
})
/** What cards and hover previews show of pages (core/page-text.ts); pages the reader may not see are left out. */
api.post('/workspaces/:ws/cards', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const { ids } = await c.req.json<{ ids: string[] }>()
  if (!Array.isArray(ids) || ids.length > 500) throw new HttpError(400, 'id 数量不对')
  return c.json(await pageCards(c.var.db, r, ids))
})
api.get('/workspaces/:ws/recent', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const recent = await recentEntries(c.var.db, r)
  const chains = await ancestorChains(c.var.db, r, recent.map(e => e.id))
  return c.json(recent.map(e => ({ ...e, path: (chains.get(e.id) ?? []).map(a => a.title) })))
})
/** The change log, newest first; `before` is the previous page's `next`. */
api.get('/workspaces/:ws/changes', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const who = c.req.query('who')
  const { rows, next } = await recentChanges(c.var.db, r, { who: who === 'bot' || who === 'other' ? who : undefined, before: c.req.query('before') })
  const chains = await ancestorChains(c.var.db, r, [...new Set(rows.filter(e => e.state === 'live').map(e => e.pageId))])
  return c.json({ rows: rows.map(e => ({ ...e, path: (chains.get(e.pageId) ?? []).map(a => a.title) })), next })
})
/** Size and activity; `offset` is the reader's Date.getTimezoneOffset(), which days are counted by. */
api.get('/workspaces/:ws/stats', async c => {
  await wsReader(c, c.req.param('ws'), ['owner'])
  const offset = Number(c.req.query('offset') ?? 0)
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) throw new HttpError(400, '时差不对')
  return c.json(await workspaceStats(c.var.db, c.req.param('ws'), offset))
})
api.get('/workspaces/:ws/collections', async c => c.json(await collectionEntries(c.var.db, await wsReader(c, c.req.param('ws')))))
api.get('/workspaces/:ws/search', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const { hits } = await search(c.var.db, r, c.req.query('q') ?? '', { limit: 50, under: c.req.query('under') || undefined })
  const chains = await ancestorChains(c.var.db, r, hits.map(h => h.id))
  return c.json(hits.map(h => ({ ...h, path: (chains.get(h.id) ?? []).map(a => a.title) })))
})

// ---- pages ----

api.post('/pages', async c => {
  const body = await c.req.json<{ id?: string, as?: string, parentId: string | null, workspaceId?: string, kind: 'page' | 'collection', title?: string, model?: 'tsx' | 'css' | 'canvas' | 'slides', properties?: Props, views?: ViewDef[] }>()
  // Sent again by itself, maybe after someone else signed in on that browser.
  if (body.as !== undefined && body.as !== c.var.userId) throw new HttpError(401, '登录的账号变了')
  // A canvas starts empty; component and style pages start from a template (a component's is written with its model, so the owner's own new page is approved).
  const model = body.kind === 'page' ? contentModelOf({ [SYS.contentModel]: body.model ?? null }) : 'markdown'
  const main = model === 'tsx' ? COMPONENT_TEMPLATE : model === 'css' ? CSS_TEMPLATE : undefined
  const props = model === 'markdown' ? body.properties : { ...body.properties, [SYS.contentModel]: model }
  const input = { userId: c.var.userId, parentId: body.parentId, workspaceId: body.workspaceId, kind: body.kind, title: body.title ?? '', main, props, views: body.views }
  // Clients may pick the id (ULID): a new page opens before the server has it, and is sent until an answer arrives.
  if (body.id !== undefined) {
    if (!isPageId(body.id)) throw new HttpError(400, '页面 id 格式不对')
    const made = await madeBefore(c.var.db, { ...input, id: body.id })
    if (made) return c.json(made)
  }
  if (body.parentId) await requirePage(c, body.parentId, EDIT)
  else await assertRole(c.var.db, body.workspaceId ?? '', c.var.userId, ['owner', 'member'])
  if (body.properties) await assertMemberProps(c.var.db, body.parentId, body.properties)
  return c.json(await makePage(c.var.db, { ...input, id: body.id }))
})

/** Values a new page starts with may only be for properties its collection defines; page settings (sys.*) never are. */
async function assertMemberProps(db: DB, parentId: string | null, props: Props) {
  const schema = parentId ? await getCollectionSchema(db, parentId) : null
  if (Object.keys(props).some(id => !schema?.properties.some(p => p.id === id))) throw new HttpError(400, '集合里没有这个属性')
}

async function pagePayload(c: C, id: string) {
  const db = c.var.db
  const { reader, level, loaded, ancestors, collection, styles } = await openPage(db, c.var.userId, id)
  // Asked only of an empty page someone may restructure: most pages have a body and skip the history lookup.
  const convertible = level >= FULL && loaded.page.kind === 'page' && !loaded.slots.main && !(await blockedFromCollection(db, loaded.page))
  const code = contentModelOf(loaded.slots.props) === 'tsx'
    ? { ...await codeStatus(db, c.env, id, loaded.shas.main ?? null), canApprove: (await approver(c, loaded.slots.props, level)).can, foreign: loaded.slots.props?.[SYS.foreign] === true }
    : null
  // Only shown, and only counts, on a public page.
  const copyableAbove = level >= FULL && loaded.page.isPublic && await isCopyable(db, loaded.page.parentId)
  return { reader, payload: { ...loaded, access: level, ancestors, collection, convertible, code, copyableAbove, styles: stylesOn(c.env) ? styles : [] } }
}

// `open`: for showing the page, so what its content names comes along (spec: 2026-12-24-page-load).
api.get('/pages/:id', async c => {
  const { reader, payload } = await pagePayload(c, c.req.param('id'))
  const { open, kids, chain } = c.req.query()
  return c.json(open ? { ...payload, extra: await pageExtra(c.var.db, reader, payload, { kids: !!kids, chain: !!chain }) } : payload)
})

/** `after` is `before` with options appended to select and multi-select properties, and nothing else changed. */
function onlyAddsOptions(before: CollectionSchema | undefined, after: CollectionSchema) {
  if (!before || before.properties.length !== after.properties.length) return false
  const bare = (s: CollectionSchema) => JSON.stringify({ ...s, properties: s.properties.map(({ options: _, ...p }) => p) })
  if (bare(before) !== bare(after)) return false
  return before.properties.every((b, i) => {
    const bo = b.options ?? [], ao = after.properties[i].options ?? []
    if (JSON.stringify(bo) === JSON.stringify(ao)) return true
    return (b.type === 'select' || b.type === 'multi_select') && ao.length > bo.length && bo.every((o, j) => JSON.stringify(o) === JSON.stringify(ao[j]))
  })
}

/**
 * Level a save needs: full when it changes access settings or a collection's structure, else edit. Appending
 * select options is filling in a value, not restructuring, so it needs edit (as in Notion).
 */
async function levelForSave(db: DB, id: string, slots: SlotsPayload) {
  const cur = await loadPage(db, id)
  if (slots.schema && JSON.stringify(slots.schema) !== JSON.stringify(cur.slots.schema ?? null) && !onlyAddsOptions(cur.slots.schema, slots.schema)) return FULL
  if (slots.props) {
    const before = cur.slots.props ?? {}, after = slots.props
    if (ownAccess(before) !== ownAccess(after) || ownPublic(before) !== ownPublic(after) || before[SYS.copyable] !== after[SYS.copyable]) return FULL
    if (JSON.stringify(ownStyle(before)) !== JSON.stringify(ownStyle(after))) return FULL
  }
  return EDIT
}

/** A newly chosen style page is published with this page: whoever chooses it must be able to read it. */
async function checkStyle(db: DB, r: Reader, id: string, props: Props | undefined) {
  const style = ownStyle(props)?.id
  if (!style || style === ownStyle((await loadPage(db, id)).slots.props)?.id) return
  const [entry] = await treeEntries(db, r, [style])
  if (entry?.contentModel !== 'css') throw new HttpError(400, '样式要选这个工作区里你能看到的样式页')
}

api.put('/pages/:id', async c => {
  const body = await c.req.json<{ base: Record<string, string>, slots: SlotsPayload, comment?: string, seal?: boolean }>()
  const { reader } = await requirePage(c, c.req.param('id'), await levelForSave(c.var.db, c.req.param('id'), body.slots))
  await checkStyle(c.var.db, reader, c.req.param('id'), body.slots.props)
  return c.json(await savePage(c.var.db, c.req.param('id'), { userId: c.var.userId, base: body.base, slots: body.slots, comment: body.comment, seal: body.seal }))
})
// The page's live body: a WebSocket to its room. The room trusts these headers, so they are always set here.
api.get('/pages/:id/room', async c => {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, '需要 WebSocket')
  const id = c.req.param('id')
  // The room would refuse too, but asking it would start it for nothing.
  assertWritable(c.env)
  const { level } = await requirePage(c, id, VIEW)
  const req = new Request(c.req.raw)
  req.headers.set('x-myo-user', c.var.userId)
  req.headers.set('x-myo-write', level >= EDIT ? '1' : '0')
  req.headers.set('x-partykit-room', id)
  return roomStub(c.env.ROOMS, id).fetch(req)
})
/** Who may let a component run: the instance owner; under full access also whoever may edit it, for one brought from elsewhere (spec: 2026-12-28-copy-pages). */
async function approver(c: C, props: Props | undefined, level: number) {
  const owner = c.var.userId === await instanceOwnerId(c.var.db)
  return { owner, can: owner || (level >= EDIT && props?.[SYS.foreign] === true && (await codePolicy(c.var.db, c.env)).mode === 'dangerously-full-access') }
}
// Let a TSX body run under TSX_MODE=review. Only the current body, so an approval never lands on a version the
// owner did not see.
api.post('/pages/:id/approve', async c => {
  const { reader, level } = await requirePage(c, c.req.param('id'), VIEW)
  const { sha } = await c.req.json<{ sha: string }>()
  const { shas, slots } = await loadPage(c.var.db, c.req.param('id'))
  const { owner, can } = await approver(c, slots.props, level)
  if (!can) throw new HttpError(403, '只有实例所有者可以审核代码')
  if (contentModelOf(slots.props) !== 'tsx') throw new HttpError(400, '不是 TSX 页面')
  if (!sha || sha !== shas.main) throw new HttpError(409, '代码已经变了，请刷新后再审核')
  if (owner) await approve(c.var.db, c.req.param('id'), sha, c.var.userId)
  if (slots.props?.[SYS.foreign]) {
    const { [SYS.foreign]: _, ...props } = slots.props
    await savePage(c.var.db, c.req.param('id'), { userId: c.var.userId, base: shas, slots: { props } })
  }
  // Visitors get component code from the cache, and approving changes what they get without changing the page.
  await bumpEpoch(c.var.db, reader.workspaceId)
  notifyChange({ type: 'code', pageId: c.req.param('id'), userId: c.var.userId })
  return c.json(await codeStatus(c.var.db, c.env, c.req.param('id'), shas.main ?? null))
})
api.post('/pages/:id/convert', async c => {
  await requirePage(c, c.req.param('id'), FULL)
  return c.json(await convertToCollection(c.var.db, c.req.param('id'), c.var.userId))
})
api.post('/pages/:id/seal', async c => { await requirePage(c, c.req.param('id'), VIEW); return c.json(await sealLatest(c.var.db, c.req.param('id'))) })

api.post('/pages/:id/move', async c => {
  const body = await c.req.json<{ parentId: string | null, workspaceId?: string, prevId?: string | null, nextId?: string | null }>()
  await requirePage(c, c.req.param('id'), FULL)
  if (body.parentId) await requirePage(c, body.parentId, EDIT)
  else if (body.workspaceId) await assertRole(c.var.db, body.workspaceId, c.var.userId, ['owner', 'member'])
  return c.json(await movePage(c.var.db, c.req.param('id'), body, { userId: c.var.userId }))
})

// Copying a page with everything below it, and reading it for a zip (core/copy.ts).
api.get('/pages/:id/copy', async c => c.json(await planCopy(c.var.db, c.var.userId, c.req.param('id'))))
api.post('/pages/:id/copy', async c => {
  const to = await c.req.json<CopyTo>()
  await requirePage(c, c.req.param('id'), VIEW)
  // Typed a moment ago and not saved yet; asking the room saves it.
  await bodyUntouched(c.req.param('id'))
  return c.json(await startCopy(c.var.db, c.env.BETTER_AUTH_SECRET, c.var.userId, c.req.param('id'), to))
})
api.post('/copies', async c => c.json(await copyBatch(c.var.db, c.env.BETTER_AUTH_SECRET, c.var.userId, await c.req.json())))
api.post('/copies/undo', async c => c.json(await undoCopy(c.var.db, c.env.BETTER_AUTH_SECRET, { userId: c.var.userId }, (await c.req.json<{ ticket: string }>()).ticket)))
api.post('/pages/:id/export', async c => {
  const { pages } = await c.req.json<{ pages: string[] }>()
  await requirePage(c, c.req.param('id'), VIEW)
  if (pages[0] === c.req.param('id')) await bodyUntouched(pages[0])
  return c.json(await exportPages(c.var.db, c.var.userId, c.req.param('id'), pages))
})

/** `?if=blank` deletes the page only when it was never touched, and for good; otherwise it changes nothing. */
api.delete('/pages/:id', async c => {
  const id = c.req.param('id')
  await requirePage(c, id, FULL)
  if (c.req.query('if') === 'blank') {
    const discarded = await discardIfBlank(c.var.db, id)
    return c.json({ deleted: discarded ? [id] : [], discarded })
  }
  return c.json({ deleted: await deletePage(c.var.db, id, { userId: c.var.userId }), discarded: false })
})

async function logShare(c: C, pageId: string, share: 'create' | 'change' | 'revoke') {
  const [page] = await c.var.db.select({ id: t.page.id, workspaceId: t.page.workspaceId, title: t.page.title }).from(t.page).where(eq(t.page.id, pageId))
  if (page) await logAction(c.var.db, 'access', page, { userId: c.var.userId }, { share })
}
/** `expiresAt` in ms; null: never; absent: as it was. */
interface ShareInput { contents: boolean, subpages: boolean, expiresAt?: number | null }
function expiry({ expiresAt }: ShareInput) {
  if (expiresAt === undefined || expiresAt === null) return expiresAt
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new HttpError(400, '失效时间要晚于现在')
  return expiresAt
}
api.get('/pages/:id/shares', async c => {
  const id = c.req.param('id')
  await requirePage(c, id, FULL)
  const [site, links] = await Promise.all([publicPath(c.var.db, id), sharesOf(c.var.db, id)])
  return c.json({ site, links })
})
api.get('/pages/:id/share-scope', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), FULL)
  return c.json(await shareScope(c.var.db, reader, c.req.param('id')))
})
// Everyone: the list holds only the links to pages they could share.
api.get('/workspaces/:ws/shares', async c => c.json(await listShares(c.var.db, await wsReader(c, c.req.param('ws')), Math.max(0, Math.floor(Number(c.req.query('offset'))) || 0))))
api.post('/pages/:id/shares', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), FULL)
  const input = await c.req.json<ShareInput>(), { contents, subpages } = input
  const raw = new Uint8Array(18)
  crypto.getRandomValues(raw)
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_')
  await c.var.db.insert(t.shareLink).values({ token, pageId: c.req.param('id'), createdAt: Date.now(), contents, subpages, grantedBy: c.var.userId, expiresAt: expiry(input) })
  await logShare(c, c.req.param('id'), 'create')
  await bumpEpoch(c.var.db, reader.workspaceId)
  return c.json((await sharesOf(c.var.db, c.req.param('id'))).find(l => l.token === token))
})
api.patch('/shares/:token', async c => {
  const [share] = await c.var.db.select().from(t.shareLink).where(and(eq(t.shareLink.token, c.req.param('token')), liveShare()))
  if (!share) throw new HttpError(404, 'Not found')
  const { reader } = await requirePage(c, share.pageId, FULL)
  const input = await c.req.json<ShareInput>(), { contents, subpages } = input
  // The link stands for whoever sets it: nobody opens up through someone else's link what they could not share themselves.
  await c.var.db.update(t.shareLink).set({ contents, subpages, grantedBy: c.var.userId, expiresAt: expiry(input) }).where(eq(t.shareLink.token, share.token))
  await logShare(c, share.pageId, 'change')
  await bumpEpoch(c.var.db, reader.workspaceId)
  return c.json((await sharesOf(c.var.db, share.pageId)).find(l => l.token === share.token))
})
api.delete('/shares/:token', async c => {
  const [share] = await c.var.db.select().from(t.shareLink).where(eq(t.shareLink.token, c.req.param('token')))
  if (!share) throw new HttpError(404, 'Not found')
  const { reader } = await requirePage(c, share.pageId, FULL)
  await c.var.db.delete(t.shareLink).where(eq(t.shareLink.token, share.token))
  await logShare(c, share.pageId, 'revoke')
  await bumpEpoch(c.var.db, reader.workspaceId)
  return c.json({ ok: true })
})

// Live updates: the admin UI keeps a WebSocket to the hub and refetches on change messages.
api.get('/live', async c => {
  if (c.req.header('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
  return await c.env.LIVE.get(c.env.LIVE.idFromName('hub')).fetch(c.req.raw) as unknown as Response
})

/** Trash entries are listed and restored by whoever has full access to them. */
api.get('/workspaces/:ws/trash', async c => {
  const r = await wsReader(c, c.req.param('ws'))
  const keep = async (ids: string[]) => {
    const out = new Set<string>()
    for (const id of ids) if (await pageLevel(c.var.db, r, id) >= FULL) out.add(id)
    return out
  }
  return c.json(await listTrash(c.var.db, r.workspaceId, keep))
})
api.post('/trash/:id/restore', async c => { await requirePage(c, c.req.param('id'), FULL); return c.json(await restorePage(c.var.db, c.req.param('id'), { userId: c.var.userId })) })
api.delete('/trash/:id', async c => { await requirePage(c, c.req.param('id'), FULL); return c.json(await purgePage(c.var.db, c.req.param('id'), { userId: c.var.userId })) })

api.get('/pages/:id/backlinks', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), VIEW)
  const back = await backlinks(c.var.db, c.req.param('id'))
  const seen = await permitted(c.var.db, reader, [...back.links.map(l => l.id), ...back.relations.flatMap(r => r.pages.map(p => p.id))])
  return c.json({
    links: back.links.filter(l => seen.has(l.id)),
    relations: back.relations.map(r => ({ ...r, pages: r.pages.filter(p => seen.has(p.id)) })).filter(r => r.pages.length),
  })
})
// The pages around this one, or the members of this collection, and how they are linked (specs: 2026-12-26-relation-graph, 2026-12-28-collection-graph).
api.get('/pages/:id/graph', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), VIEW)
  const depth = Math.min(3, Math.max(1, Math.floor(Number(c.req.query('depth'))) || 2))
  return c.json(await pageGraph(c.var.db, reader, c.req.param('id'), { depth, outer: c.req.query('outer') === '1', by: c.req.query('by') }))
})
api.get('/pages/:id/revisions', async c => { await requirePage(c, c.req.param('id'), VIEW); return c.json(await listRevisions(c.var.db, c.req.param('id'))) })
api.get('/revisions/:id', async c => {
  const rev = await loadRevision(c.var.db, c.req.param('id'))
  await requirePage(c, rev.rev.pageId, VIEW)
  return c.json(rev)
})
api.post('/pages/:id/rollback', async c => {
  const { revId } = await c.req.json<{ revId: string }>()
  const target = await loadRevision(c.var.db, revId)
  await requirePage(c, c.req.param('id'), await levelForSave(c.var.db, c.req.param('id'), target.slots))
  return c.json(await rollback(c.var.db, c.req.param('id'), revId, c.var.userId))
})


/** Rows one request returns at most. */
const MAX_ROWS = 500
const rowLimit = (n: unknown, fallback: number) => Math.min(MAX_ROWS, Math.max(1, Math.floor(Number(n)) || fallback))
/** Counts a client got with the first page and sends along for the next ones. */
const knownCounts = (total: unknown, all: unknown) => {
  const [t, a] = [Number(total ?? NaN), Number(all ?? NaN)]
  return Number.isSafeInteger(t) && Number.isSafeInteger(a) && t >= 0 && a >= 0 ? { total: t, all: a } : undefined
}

// One page of a collection as a view shows it; filters and sorts, when given, are those of a view being edited.
api.post('/collections/:id/query', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), VIEW)
  const q = await c.req.json<{ view?: string, filters?: ViewFilter[], sorts?: ViewSort[], offset?: number, limit?: number, known?: { total: number, all: number } }>()
  return c.json(await queryView(c.var.db, reader, c.req.param('id'), { viewId: q.view, filters: q.filters, sorts: q.sorts, known: q.known && knownCounts(q.known.total, q.known.all), offset: Math.max(0, Math.floor(Number(q.offset)) || 0), limit: rowLimit(q.limit, 100) }))
})
// Changing a property's type converts members' values: preview, then the definition, then the values in batches.
api.post('/collections/:id/properties/:prop/convert', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), FULL)
  const { type, preview } = await c.req.json<{ type: PropType, preview?: boolean }>()
  return c.json(await convertProperty(c.var.db, reader, c.var.userId, c.req.param('id'), c.req.param('prop'), type, !!preview))
})
api.post('/collections/:id/properties/:prop/convert-values', async c => {
  const { reader } = await requirePage(c, c.req.param('id'), FULL)
  const { from, ids } = await c.req.json<{ from: PropertyDef, ids: string[] }>()
  return c.json(await convertValues(c.var.db, reader, c.var.userId, c.req.param('id'), c.req.param('prop'), from, ids))
})
/** The first rows of several embedded views at once. */
api.post('/views', async c => {
  const { views } = await c.req.json<{ views: { id: string, limit?: number }[] }>()
  if (!Array.isArray(views) || !views.length || views.length > 50) throw new HttpError(400, '视图数量不对')
  return c.json({ views: await queryViews(c.var.db, c.var.userId, views.map(v => ({ id: String(v.id), limit: rowLimit(v.limit, 50) }))) })
})
api.get('/views/:id', async c => {
  const colId = await findViewCollection(c.var.db, c.req.param('id'))
  if (!colId) throw new HttpError(404, 'view 不存在')
  const { reader } = await requirePage(c, colId, VIEW)
  return c.json(await queryView(c.var.db, reader, colId, { viewId: c.req.param('id'), offset: Math.max(0, Math.floor(Number(c.req.query('offset'))) || 0), limit: rowLimit(c.req.query('limit'), 50), known: knownCounts(c.req.query('total'), c.req.query('all')) }))
})

// ---- files: each workspace sees its own ----

api.post('/workspaces/:ws/files', async c => {
  await wsReader(c, c.req.param('ws'))
  assertWritable(c.env)
  const form = await c.req.formData()
  const f = form.get('file')
  if (!f || typeof f === 'string') throw new HttpError(400, '缺少文件')
  return c.json(await uploadFile(c.var.db, c.var.files, c.req.param('ws'), await f.arrayBuffer(), f.name, f.type, undefined, await readPreviews(form)))
})
api.post('/workspaces/:ws/files/import', async c => {
  await wsReader(c, c.req.param('ws'))
  assertWritable(c.env)
  const { url } = await c.req.json<{ url: string }>()
  return c.json(await importUrl(c.var.db, c.var.files, c.req.param('ws'), url))
})
api.post('/workspaces/:ws/files/info', async c => {
  await wsReader(c, c.req.param('ws'))
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json(await filesInfo(c.var.db, c.req.param('ws'), ids))
})
api.get('/workspaces/:ws/files', async c => {
  await wsReader(c, c.req.param('ws'), ['owner', 'member'])
  const q = c.req.query()
  return c.json(await listFiles(c.var.db, c.req.param('ws'), { q: q.q, kind: q.kind as FileQuery['kind'], sort: q.sort as FileQuery['sort'], offset: Number(q.offset ?? 0), limit: Math.min(200, Number(q.limit ?? 60)) }))
})
// Faces are looked for in the browser (spec: 2026-12-26-page-text), and covers of videos made there (2026-12-28-client-thumbs);
// these hand out the files and take the answers. Without `kind` only pictures: a tab opened before videos had covers takes
// whatever it gets for one.
api.get('/files/unseen', async c => c.json(await unseenFiles(c.var.db, c.var.userId, c.req.query('kind') === 'video' ? 'video' : 'image', c.req.query('before'))))
// Never through `unseen`: a tab opened before this existed takes whatever it gets there for a picture to look for a face in.
api.get('/files/large', async c => c.json(await largeFiles(c.var.db, c.var.files, c.var.userId, c.req.query('after') ?? '')))
/** `manual`: a person's own choice, which replaces what is there. */
api.put('/workspaces/:ws/files/:id/face', async c => {
  await wsReader(c, c.req.param('ws'), ['owner', 'member'])
  const { face, manual } = await c.req.json<{ face: unknown, manual?: boolean }>(), ws = c.req.param('ws'), id = c.req.param('id')
  return c.json(manual === true ? await setFace(c.var.db, ws, id, c.var.userId, face) : await noteFace(c.var.db, ws, id, face))
})
/** A form with `thumb320`, `thumb800` and `thumb1600`, those the browser could make; with `fill`, only for the gaps. */
api.put('/workspaces/:ws/files/:id/thumbs', async c => {
  await wsReader(c, c.req.param('ws'), ['owner', 'member'])
  assertWritable(c.env)
  const form = await c.req.formData(), { thumbs } = await readPreviews(form)
  return c.json(await redoThumbs(c.var.db, c.var.files, c.req.param('ws'), c.req.param('id'), c.var.userId, thumbs, !!form.get('fill')))
})
/** A form with `poster`, `width` and `height`, or with `unreadable` when the browser cannot play the video. */
api.put('/workspaces/:ws/files/:id/poster', async c => {
  await wsReader(c, c.req.param('ws'), ['owner', 'member'])
  const form = await c.req.formData(), poster = await readPoster(form)
  if (!poster && !form.get('unreadable')) throw new HttpError(400, '缺少封面')
  return c.json(await notePoster(c.var.db, c.var.files, c.req.param('ws'), c.req.param('id'), poster))
})
api.get('/workspaces/:ws/files/:id/usage', async c => {
  await wsReader(c, c.req.param('ws'), ['owner', 'member'])
  return c.json(await fileUsage(c.var.db, c.req.param('ws'), c.req.param('id')))
})
api.patch('/workspaces/:ws/files/:id', async c => {
  await wsReader(c, c.req.param('ws'), ['owner'])
  return c.json(await renameFile(c.var.db, c.req.param('ws'), c.req.param('id'), (await c.req.json<{ name: string }>()).name))
})
api.delete('/workspaces/:ws/files/:id', async c => {
  await wsReader(c, c.req.param('ws'), ['owner'])
  return c.json(await deleteFile(c.var.db, c.var.files, c.req.param('ws'), c.req.param('id'), c.req.query('force') === '1'))
})
api.get('/workspaces/:ws/orphans', async c => { await wsReader(c, c.req.param('ws'), ['owner']); return c.json(await listOrphans(c.var.db, c.req.param('ws'))) })
api.post('/workspaces/:ws/orphans/delete', async c => {
  await wsReader(c, c.req.param('ws'), ['owner'])
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json({ deleted: await deleteOrphans(c.var.db, c.var.files, c.req.param('ws'), ids) })
})
// Instance maintenance: the sweep and the size backfill work on all files at once.
api.post('/orphans/sweep', async c => { await requireInstanceOwner(c); return c.json(await sweep(c.var.db)) })
api.post('/files/backfill-sizes', async c => {
  await requireInstanceOwner(c)
  return c.json(await backfillImageSizes(c.var.db, c.var.files, Math.min(50, Number((await c.req.json<{ limit?: number }>()).limit ?? 20))))
})

// ---- API tokens: each person manages their own; scope and level decide what a token reaches ----

function newToken() {
  const raw = new Uint8Array(32)
  crypto.getRandomValues(raw)
  return 'myocms_' + [...raw].map(b => b.toString(16).padStart(2, '0')).join('')
}
type TokenBody = { name?: string, cap?: TokenCap, workspaceIds?: string[] | null, workspaceCaps?: WorkspaceCaps | null, pageId?: string | null }
/**
 * The fields the body gives, validated. Scope is replaced as a whole when either `workspaceIds` or `pageId` is
 * given: a page, else the listed workspaces, else every workspace. Only workspaces and pages of workspaces the
 * person belongs to are accepted. `workspaceCaps` comes with the `cap` and `workspaceIds` it refines; a body that
 * gives either without it drops the ones there were, so lowering `cap` lowers every workspace.
 */
async function tokenFields(db: DB, userId: string, body: TokenBody) {
  const out: Partial<typeof t.apiToken.$inferInsert> = {}
  if (body.name !== undefined) out.name = body.name.trim() || '未命名'
  if (body.cap !== undefined) {
    if (!(TOKEN_CAPS as readonly string[]).includes(body.cap)) throw new HttpError(400, '未知的 Token 级别')
    out.cap = body.cap
  }
  if (body.pageId !== undefined || body.workspaceIds !== undefined) {
    if (body.pageId) {
      const ws = await workspaceOf(db, body.pageId)
      if (!ws || !await memberRole(db, ws, userId)) throw new HttpError(400, '连接的页面不存在，或不在你加入的工作区里')
      Object.assign(out, { pageId: body.pageId, workspaceIds: null })
    } else if (body.workspaceIds) {
      const ids = [...new Set(body.workspaceIds)]
      if (!ids.length) throw new HttpError(400, '请至少选择一个工作区')
      for (const id of ids) if (!await memberRole(db, id, userId)) throw new HttpError(400, '只能选择你加入的工作区')
      Object.assign(out, { pageId: null, workspaceIds: ids })
    } else Object.assign(out, { pageId: null, workspaceIds: null })
  }
  if (body.workspaceCaps) {
    if (!out.cap || !out.workspaceIds) throw new HttpError(400, '按工作区设置级别时，要同时给出 cap 和 workspaceIds')
    const caps = Object.entries(body.workspaceCaps)
    for (const [id, cap] of caps) {
      if (!out.workspaceIds.includes(id)) throw new HttpError(400, '只能给选中的工作区设置级别')
      if (!(TOKEN_CAPS as readonly string[]).includes(cap)) throw new HttpError(400, '未知的 Token 级别')
    }
    const differ = caps.filter(([, cap]) => cap !== out.cap)
    out.workspaceCaps = differ.length ? Object.fromEntries(differ) : null
  } else if (out.cap || out.workspaceIds !== undefined) out.workspaceCaps = null
  return out
}
const mineWhere = (c: C, id?: string) => and(eq(t.apiToken.userId, c.var.userId), id ? eq(t.apiToken.id, id) : undefined)
/** One of the signed-in person's tokens, or 404. */
async function myToken(c: C) {
  const [row] = await c.var.db.select({ id: t.apiToken.id }).from(t.apiToken).where(mineWhere(c, c.req.param('id')))
  if (!row) throw new HttpError(404, 'Not found')
  return row.id
}
api.get('/me/tokens', async c => c.json(await c.var.db.select({
  id: t.apiToken.id, name: t.apiToken.name, cap: t.apiToken.cap, workspaceIds: t.apiToken.workspaceIds, workspaceCaps: t.apiToken.workspaceCaps, pageId: t.apiToken.pageId,
  // The connected page may sit in another workspace than the one open in the admin, so its title comes along.
  pageTitle: t.page.title, createdAt: t.apiToken.createdAt, lastUsedAt: t.apiToken.lastUsedAt,
}).from(t.apiToken).leftJoin(t.page, eq(t.page.id, t.apiToken.pageId)).where(mineWhere(c)).orderBy(desc(t.apiToken.createdAt))))
api.post('/me/tokens', async c => {
  const token = newToken()
  const fields = await tokenFields(c.var.db, c.var.userId, await c.req.json<TokenBody>())
  await c.var.db.insert(t.apiToken).values({ name: '未命名', cap: 'view', ...fields, id: ulid(), userId: c.var.userId, tokenHash: await tokenHash(token), createdAt: Date.now() })
  return c.json({ token })
})
api.patch('/me/tokens/:id', async c => {
  const id = await myToken(c)
  const set = await tokenFields(c.var.db, c.var.userId, await c.req.json<TokenBody>())
  if (Object.keys(set).length) await c.var.db.update(t.apiToken).set(set).where(eq(t.apiToken.id, id))
  // CMS responses are cached per token; a narrowed level or scope must not keep serving what it could read before.
  await bumpSharedEpoch(c.var.db)
  return c.json({ ok: true })
})
// Rotation replaces the secret in place: the old one stops working on the next request (lookups are not cached).
api.post('/me/tokens/:id/rotate', async c => {
  const id = await myToken(c)
  const token = newToken()
  await c.var.db.update(t.apiToken).set({ tokenHash: await tokenHash(token) }).where(eq(t.apiToken.id, id))
  return c.json({ token })
})
api.delete('/me/tokens/:id', async c => {
  const id = await myToken(c)
  await c.var.db.delete(t.apiToken).where(eq(t.apiToken.id, id))
  return c.json({ ok: true })
})

// ---- OAuth: consent, connected apps, the owner's own apps ----

/**
 * The consent page's answer. The provider records consent and returns where to send the browser; when that is the
 * app with a code and `content` was asked for, what the app may do (same level and scope as a token) is saved
 * before the browser goes, so it is in place by the time the app exchanges the code.
 */
api.post('/oauth/consent', async c => {
  const body = await c.req.json<{ accept: boolean, oauth_query: string, grant?: TokenBody }>()
  const auth = authFor(c)
  let grant: { clientId: string, scope: Parameters<typeof saveGrant>[3] } | null = null
  if (body.accept) {
    if (!await verifyOAuthQueryParams(body.oauth_query, (await auth.$context).secret)) throw new HttpError(400, '授权请求已过期，请回到应用重新发起')
    const query = new URLSearchParams(body.oauth_query)
    const clientId = query.get('client_id')
    if (!clientId) throw new HttpError(400, '授权请求缺少 client_id')
    if ((query.get('scope') ?? '').split(' ').includes(CONTENT_SCOPE)) {
      const f = await tokenFields(c.var.db, c.var.userId, { ...body.grant, name: undefined })
      if (!f.cap) throw new HttpError(400, '请选择应用能做什么')
      grant = { clientId, scope: { cap: f.cap, workspaceIds: f.workspaceIds ?? null, workspaceCaps: f.workspaceCaps ?? null, pageId: f.pageId ?? null } }
    }
  }
  const r = await auth.api.oauth2Consent({ body: { accept: body.accept, oauth_query: body.oauth_query }, headers: c.req.raw.headers })
  // Anything but a code (denied, sent back to sign in) leaves no grant behind.
  if (grant && new URL(r.url, c.req.url).searchParams.has('code')) await saveGrant(c.var.db, c.var.userId, grant.clientId, grant.scope)
  return c.json(r)
})
api.get('/me/connections', async c => c.json(await listConnections(c.var.db, c.var.userId)))
api.patch('/me/connections/:clientId', async c => {
  const clientId = c.req.param('clientId')
  const [g] = await c.var.db.select().from(t.oauthGrant).where(and(eq(t.oauthGrant.userId, c.var.userId), eq(t.oauthGrant.clientId, clientId)))
  if (!g) throw new HttpError(404, '这个应用没有访问内容的授权')
  const f = await tokenFields(c.var.db, c.var.userId, { ...await c.req.json<TokenBody>(), name: undefined })
  await saveGrant(c.var.db, c.var.userId, clientId, { cap: f.cap ?? g.cap, workspaceIds: f.workspaceIds !== undefined ? f.workspaceIds : g.workspaceIds, workspaceCaps: f.workspaceCaps !== undefined ? f.workspaceCaps : g.workspaceCaps, pageId: f.pageId !== undefined ? f.pageId : g.pageId })
  return c.json({ ok: true })
})
api.delete('/me/connections/:clientId', async c => {
  await revokeApp(c.var.db, c.var.userId, c.req.param('clientId'))
  return c.json({ ok: true })
})

/** Apps the owner registers by hand (their own sites); clients that registered themselves are not listed. */
api.get('/admin/apps', async c => {
  await requireInstanceOwner(c)
  return c.json((await c.var.db.select().from(t.oauthClient).where(eq(t.oauthClient.userId, c.var.userId)).orderBy(desc(t.oauthClient.createdAt)))
    .map(r => ({ clientId: r.clientId, name: r.name ?? '', icon: r.icon, redirectUris: jsonList(r.redirectUris), createdAt: r.createdAt?.getTime() ?? null })))
})
type AppBody = { name?: string, icon?: string | null, redirectUris?: string[] }
function appFields(body: AppBody) {
  const name = body.name?.trim()
  if (body.name !== undefined && !name) throw new HttpError(400, '应用名称不能为空')
  const redirectUris = body.redirectUris?.map(u => u.trim()).filter(Boolean)
  if (redirectUris) {
    if (!redirectUris.length) throw new HttpError(400, '至少填一个回调地址')
    for (const u of redirectUris) if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(u)) throw new HttpError(400, `回调地址须是 https（本机调试可用 http://localhost）：${u}`)
  }
  return { client_name: name, logo_uri: body.icon === null ? undefined : body.icon?.trim() || undefined, redirect_uris: redirectUris }
}
api.post('/admin/apps', async c => {
  await requireInstanceOwner(c)
  const f = appFields(await c.req.json<AppBody>())
  if (!f.client_name || !f.redirect_uris) throw new HttpError(400, '请填写应用名称和回调地址')
  const r = await authFor(c).api.createOAuthClient({ body: { ...f, client_name: f.client_name, redirect_uris: f.redirect_uris, token_endpoint_auth_method: 'client_secret_basic' }, headers: c.req.raw.headers })
  return c.json({ clientId: r.client_id, clientSecret: r.client_secret })
})
api.patch('/admin/apps/:clientId', async c => {
  await requireInstanceOwner(c)
  const f = appFields(await c.req.json<AppBody>())
  await authFor(c).api.updateOAuthClient({ body: { client_id: c.req.param('clientId'), update: f }, headers: c.req.raw.headers })
  return c.json({ ok: true })
})
api.post('/admin/apps/:clientId/rotate', async c => {
  await requireInstanceOwner(c)
  const r = await authFor(c).api.rotateClientSecret({ body: { client_id: c.req.param('clientId') }, headers: c.req.raw.headers })
  return c.json({ clientSecret: r.client_secret })
})
api.delete('/admin/apps/:clientId', async c => {
  await requireInstanceOwner(c)
  await authFor(c).api.deleteOAuthClient({ body: { client_id: c.req.param('clientId') }, headers: c.req.raw.headers })
  return c.json({ ok: true })
})

// Importing a Notion HTML export: the browser (or scripts/notion/upload.ts) converts it, uploads the files through
// /files, then calls check once, import per batch of pages (parents first), and finish per batch of ids.
api.post('/workspaces/:ws/import/check', async c => {
  await wsReader(c, c.req.param('ws'))
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json(await importCheck(c.var.db, c.req.param('ws'), ids))
})
api.post('/workspaces/:ws/import', async c => {
  const ws = c.req.param('ws')
  const r = await wsReader(c, ws)
  const body = await c.req.json<{ parentId: string | null, pages: ImportPage[], fileIds: Record<string, string>, update?: boolean }>()
  return c.json(await importPages(c.var.db, r, c.var.userId, ws, body))
})
api.post('/workspaces/:ws/import/finish', async c => {
  await wsReader(c, c.req.param('ws'))
  const { ids } = await c.req.json<{ ids: string[] }>()
  return c.json(await importFinish(c.var.db, c.req.param('ws'), ids))
})
api.post('/rematerialize', async c => {
  await requireInstanceOwner(c)
  const { offset, limit } = await c.req.json<{ offset: number, limit: number }>()
  return c.json(await rematerializeAll(c.var.db, offset, limit))
})

// Body syntax references as markdown, for people and agents alike (the files the editors' help shows).
app.get('/api/docs/syntax/:topic?', c => {
  const topic = SYNTAX_TOPICS.find(t => t === (c.req.param('topic') ?? 'markdown'))
  return topic ? c.text(SYNTAX[topic], 200, { 'content-type': 'text/markdown; charset=utf-8' }) : c.notFound()
})

app.route('/api', api)

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env) {
    const guard = new WriteGuard(env)
    if (guard.state) return
    const db = getDb(guardD1(env.DB, guard))
    await sweepShares(db)
    await sweep(db)
  },
} satisfies ExportedHandler<Env>

export { LiveHub } from './live/hub'
export { PageRoom } from './live/room'
