import { readOnlyOf, type ReadOnlyEnv } from './core/read-only'
import { readOnlyToolText, type ReadOnly } from '@/shared/read-only'
import { mentionedIds } from '@/shared/mentions'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker-provider.js'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { chunk, type DB } from './db'
import * as t from './db/schema'
import { HttpError, assertMedia, backlinks, createPage, deletePage, getCollectionSchema, loadPage, loadRevision, movePage, pageTitles, parentCollection, savePage } from './core/pages'
import { discardIfBlank } from './core/trash'
import { EDIT, FULL, VIEW, accessWhere, pageLevel, permitted, readerFor, tokenCovers, workspaceOf, type Actor, type Reader } from './core/access'
import { assertAliasFree, releaseAlias, resolveWorkspace, setAlias, updateWorkspace } from './core/workspaces'
import { IMPORT_BATCH, importCheck, importFinish, importPages, type ImportPage } from './core/import'
import { monotonicFactory, ulid } from 'ulid'
import { queryRows } from './core/collections'
import { CONVERT_BATCH, convertProperty, convertValues, pendingConversion } from './core/convert'
import { search } from './core/search'
import { fillTitles } from './core/page-text'
import { recentChanges } from './core/log'
import { lineDiff, listVersions, versionsById, type Version } from './core/history'
import { ancestorChains } from './core/tree'
import { botNameOf } from '@/shared/log'
import { dropExt, fileIdOf, fileRef } from '@/shared/file-ref'
import { ACCESS, ANY_OF_OPS, MAX_FILTER_VALUES, fileUrl, listOf, COVER_FROM_BODY, COVER_FROM_PAGE, OPTION_COLORS, PROP_TYPE_LABEL, SYS, SYSTEM_FIELDS, SYS_IMAGES, TOKEN_CAPS, VIEW_NAME, VIEW_TYPES, ownAccess, ownPublic, setOwnAccess, normalizeSlug, slugsOf, type CollectionSchema, type FilterOp, type MemberRole, type PropType, type PropertyDef, type Props, type PropValue, type SelectOption, type ViewDef, type ViewFilter, type SlotsPayload, type ViewSort } from '@/shared/model'
import { boardGroup } from '@/shared/board'
import { columnsOf } from '@/shared/view'
import { MAX_SIZE, listFiles, reuseFile, uploadFile } from './core/files'
import type { EmojiStyle } from '@/shared/emoji-style'
import { extractRefs, parseMd, type Node } from '@/shared/markdown'
import { markdownParams, tsxParams } from '@/shared/params'
import { contentModelOf, type ContentModel } from '@/shared/model'
import { canvasBody, canvasRefs, parseCanvas } from '@/shared/canvas'
import { blocksText, textBlocks } from '@/shared/page-text'
import { SYNTAX, SYNTAX_TOPICS } from '@/shared/syntax'
import { approvalOf } from './core/code'
import { publicPath } from './site'
import { previewProblems, signPreview } from './core/preview'
import type { CodeEnv } from './core/code'
import { typeCheckOn, typeErrors, type TypeCheckEnv } from './core/type-check'
import { fetchUrl, signUpload } from './core/ingest'

// MCP over stateless streamable HTTP: a fresh server per request, nothing kept between calls.
// Properties are exchanged by *name* with readable values; ids stay internal, so agents cannot
// mistype a random property id or silently invent select options.

const instructions = (origin: string) => `Myosotis (myo) is a self-hosted knowledge base and headless CMS, modelled on Notion (nested pages, databases) and MediaWiki (revision history, links by id, Bucket-style typed data). Writing happens in a markdown dialect.

Concepts
- Workspace: a set of top-level pages and everything under them, with its own files and settings. Slugs are unique within a workspace. Your token acts for you within its scope: all your workspaces, some of them, or one page and its subtree. What it may do can differ by workspace: one may be yours to edit, another only to read. list_workspaces shows the ones it reaches, with your access in each. Operations on a page find its workspace from the page; the few that take no page (search, files, top-level pages, imports) take "workspace" (id or alias), required when your token reaches more than one.
- Page: title, markdown body, optional icon, cover and one-line description, child pages. Every save is kept as a version; page_history reads them, and recent_changes tells who changed what lately.
- Collection: a page whose children are its members (rows). It defines typed properties (text, number, checkbox, date, url, select, multi_select, files, relation) and views (${VIEW_TYPES.join(', ')}). Members carry property values; read and write them by property name. read_page on a collection shows its properties and views; create_collection, add_properties, update_property, remove_property, update_view and remove_view change them.
- Relation: a property pointing at members of a collection. The reverse direction ("referenced by") is derived, never stored twice.
- Links between pages: page links in bodies and in the text properties of members, and page cards on canvases, all count as backlinks and are drawn in the page's relation graph (${origin}/p/<page id>/graph, for people). In a text property the words before a colon name the relation, "Brother: :page{#<id>}"; a relation property is named by the property.
- Access (as in Notion): each page has a member default access (none, view, edit, full) and a public switch, both inherited from the parent unless set; people may also be granted access to a page. public pages are what websites read through the CMS API and the public site. view reads, edit changes bodies and property values, adds select options and edits views, full also changes access, moves, trashes and edits collection properties.
- Slugs: a page's addresses; the first is canonical, the rest are aliases that redirect to it. read_page and query_collection take a slug in place of the id, together with its workspace (the first part of /s/<workspace>/<slug>), and return the id, which every other operation needs.
- Addresses: a page opens in the admin at ${origin}/p/<page id> (the link to give a person who will edit it); a public page reads on its workspace's site at ${origin}/s/<workspace alias or id>/<slug or page id>. read_page returns both as url and public_url.
- Files: uploaded images and attachments of a workspace, referenced as upload:<id>.<ext> (an image in the body is ![](upload:<id>.png), a font in a style page url(upload:<id>.woff2)). The extension only shows what the file is: upload:<id> means the same. Find them with search_files; add them with create_uploads, then write the returned ref into a page. Keep existing references intact.

Body syntax: call read_syntax (or read the resource myo://docs/syntax) before writing a markdown body. The other content models have a reference of their own: read_syntax with topics ["tsx"], ["css"] or ["canvas"], only when you write such a page. Essentials:
- Link pages by id: :page{#<id>} (shows the live title) or [text](page:<id>). Never link to a URL for a page.
- Directives: :span[text]{.c-red}, :::callout … :::, :::gallery … ::: (around several images), :::toggle[title] … :::, ::::columns / :::column, ::::tabs / :::tab[title], ::view{#<view id>}, ::bookmark{url=…}.
- React component pages (content_model "tsx"): the body is TSX source (export default a React component; declare its props as \`export interface Props\`). create_pages takes content_model "tsx". Under review mode your edits run only after the owner approves them; read_page's code_review says whether the current source is approved. Style it with Tailwind CSS 4 classes in className rather than inline styles; no setup needed, theme colours are named bg-surface, text-ink, border-line and so on, and a class name put together from pieces has no effect. Follow the rules in read_syntax topic "tsx"; above all, timers, listeners and subscriptions go in useEffect with a cleanup, never at the top level of the module.
- Style pages (content_model "css"): the body is plain CSS. ::include{#<id>} adds it to the body it is written in (or to every page embedding that template); its selectors reach only that body. Give content classes with :::div{.card} … ::: or :span[…]{.x}, and use the --myo-* variables (listed in read_syntax topic "css"), which follow the light and dark theme.
- Canvas pages (content_model "canvas"): a whiteboard. The body is one JSON object per line, each a node or an edge of JSON Canvas 1.0: notes, cards of pages, views and images, groups, and lines with labels between them. Add, move or relabel things with "edits" that replace whole lines. read_syntax topic "canvas" has the fields and how to lay cards out without overlaps. A canvas cannot be embedded in another page.
- Embed a page (a template or React component) by id: ::include{#<id> param="value"}, or inline :include{…}. It is read with each reader's own access: a public page embedding a template shows visitors a warning instead unless the template is public too. Make templates used on public pages public.
- In a template, :param[name]{default="…"} is what the include passes and ::slot the content it wraps. :prop[name]{default="…"} is a property of the page being read itself, by property name: one infobox template serves every member of a collection. Components get the same from useViewingPage() of 'myo:context', and other pages from usePage(id).

Working rules
- Search before creating; the page may exist under another title.
- Operations that take a list (update_pages, create_pages, create_uploads, move_pages, trash_pages, add_properties): put the whole job in one call instead of one call per item; for a single item, pass a list of one. Except for add_properties, each item succeeds or fails on its own: check every result's "ok" and retry only the failed ones.
- Before changing pages, read them and pass their "base" unchanged: read_page for a body, query_collection for the properties, icons and covers of a collection's members (its rows carry "base"; no need to read each page). A conflict means someone edited meanwhile: look at what changed, merge, retry.
- Prefer "edits" (exact find-and-replace) over rewriting the whole markdown; keep the author's wording unless asked to rewrite.
- "The page I just edited" and the like: recent_changes with who "people" (your own edits, made for the same person, are under "bots").
- To bring something back, find the version with page_history ("until" for a date), read what is gone since (compare "current"), and put back only what was asked for with update_pages. Restoring a whole page at once is done by a person, on the page's history in the admin.
- Use existing select options; create new ones only when asked to (create_missing_options).
- After changing how a page looks (styles, components, layout), check it with preview_page if you have a browser tool.
- Your permissions follow your token's level and your own access; a "not found" may mean the page is not visible to you.`

const LEAD_MAX = 500

/** Characters, not UTF-16 units (an emoji is one): search counts with SQLite's length(), and the two must agree. */
const charCount = (text: string) => [...text].length

/** A body's top-level headings (# to ###), the text before the first one, and its length: read_page's outline. */
async function outlineOf(db: DB, reader: Reader, md: string) {
  const nodes = parseMd(md).children ?? []
  const first = nodes.findIndex(n => n.type === 'heading')
  const blocks = (list: Node[]) => textBlocks({ type: 'root', children: list })
  const headings = nodes.filter(n => n.type === 'heading' && Number(n.depth) <= 3)
  const [lead, ...texts] = await fillTitles(db, reader, [
    blocksText(blocks(first < 0 ? nodes : nodes.slice(0, first)).filter(b => b.kind !== 'code')),
    ...headings.map(n => blocksText(blocks([n]))),
  ])
  return {
    outline: headings.map((n, i) => ({ level: Number(n.depth), text: texts[i] })),
    lead: lead.length > LEAD_MAX ? lead.slice(0, LEAD_MAX) + '…' : lead, body_length: charCount(md),
  }
}

/** A whole canvas body as it is stored, one item per line; a bad item refuses it, naming its line. */
function canvasIn(input: string) {
  const r = canvasBody(input)
  if ('error' in r) throw new ToolError(`Not a valid canvas body, nothing was saved. ${r.error}. read_syntax with topics ["canvas"] describes the format.`)
  return r.body
}

/** How to embed a page and what it takes (spec: page components, 11), for agents as for the editor's panel. */
function embedOut(id: string, model: ContentModel, body: string) {
  if (model === 'css') return { syntax: `::include{#${id}}`, params: [], takes_content: false, note: 'A style page: including it adds its CSS to the page and shows nothing.' }
  const declared = model === 'tsx' ? tsxParams(body) : markdownParams(body)
  return {
    syntax: `::include{#${id}}`,
    params: (declared?.params ?? []).map(p => ({
      name: p.name, required: !p.optional,
      ...(p.default !== undefined ? { default: p.default } : {}), ...(p.options ? { options: p.options } : {}),
      ...(p.type ? { type: p.type } : {}), ...(p.role ? { role: p.role } : {}), ...(p.description ? { description: p.description } : {}),
    })),
    takes_content: declared?.children ?? false,
    ...(model === 'tsx' && !declared ? { note: 'The source declares no Props interface; read it for the props it uses.' } : {}),
  }
}

/** Pages list_children lists at most when it goes deeper than one level. */
const TREE_MAX = 200

export type TokenActor = Extract<Actor, { kind: 'token' }>
/** `actor` is the token; it is resolved per workspace (readerIn), since its scope may span several. */
export type Ctx = { db: DB, userId: string, source: string, origin: string, actor: TokenActor, env: CodeEnv & ReadOnlyEnv & TypeCheckEnv, files: { bucket: R2Bucket, secret: string } }

class ToolError extends Error { status = 400 }
class Forbidden extends ToolError { status = 403 }
class NotFound extends ToolError { status = 404 }

/** HTTP status of a failed op, read by the /api/v1 transport (MCP only sees isError). */
const STATUS = new WeakMap<object, number>()
const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] })
const fail = (e: unknown, status: number) => {
  const r = { isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] }
  STATUS.set(r, status)
  return r
}
const refuse = (state: ReadOnly) => {
  const r = fail(new Error(readOnlyToolText(state)), 503)
  FROZEN.set(r, { code: 'read_only', reason: state.reason })
  return r
}
/** What /api/v1 adds to a refusal while the instance is read-only. */
const FROZEN = new WeakMap<object, { code: string, reason: string }>()
const statusOf = (e: unknown) => e instanceof ToolError || e instanceof HttpError ? e.status : 500
const conflictOf = (e: unknown) => e instanceof HttpError && e.status === 409 ? e.body as { conflict?: boolean, roles?: string[] } | undefined : undefined
async function run(fn: () => Promise<unknown>) {
  try { return ok(await fn()) } catch (e) {
    if (e instanceof BatchFailed) {
      const r = { ...ok({ error: e.message, results: e.results }), isError: true }
      STATUS.set(r, e.status)
      BATCH.add(r)
      return r
    }
    if (conflictOf(e)?.conflict) return fail(new Error('Conflict: the page changed since you read it. Call read_page again, merge your edit into the new content, and retry with the new base.'), 409)
    return fail(e, statusOf(e))
  }
}

// ---- batches ----
// D1 has no transaction across several saves, so a list cannot succeed or fail as a whole: each item is handled on
// its own and answered in the order given, and the agent retries only what failed.

/** Every item of a list failed: the call itself counts as failed, with the first item's status. */
class BatchFailed extends Error {
  constructor(readonly status: number, readonly results: unknown[]) { super('Every item failed.') }
}
/** Failed results whose text is already a JSON object, for /api/v1. */
const BATCH = new WeakSet<object>()

type Outcome = { id: Record<string, unknown> } & ({ value: Record<string, unknown> } | { error: unknown, more?: Record<string, unknown> })
function batchOut(outcomes: Outcome[]) {
  const results = outcomes.map(o => 'error' in o
    ? { ok: false, ...o.id, error: o.error instanceof Error ? o.error.message : String(o.error), ...o.more }
    : { ok: true, ...o.id, ...o.value })
  const [first] = outcomes
  if (first && 'error' in first && outcomes.every(o => 'error' in o)) throw new BatchFailed(statusOf(first.error), results)
  return { results }
}

/** Runs `fn` over the items, at most `width` at a time; outcomes keep the items' order. */
async function eachItem<T>(items: T[], width: number, id: (item: T) => Record<string, unknown>, fn: (item: T, i: number) => Promise<Record<string, unknown>>, more?: (item: T, e: unknown) => Promise<Record<string, unknown> | undefined>): Promise<Outcome[]> {
  const out: Outcome[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      try { out[i] = { id: id(items[i]), value: await fn(items[i], i) } } catch (error) {
        out[i] = { id: id(items[i]), error, more: await more?.(items[i], error).catch(() => undefined) }
      }
    }
  }))
  return out
}

const TYPE_ERRORS = ' React component pages are type-checked once saved: "type_errors" lists what is wrong in the source, empty when nothing is; the page is saved either way.'

/** The outcomes with "type_errors" added for the components among them; `component` gives an item's page when it is one and its source was written. */
async function withTypeErrors(ctx: Ctx, outcomes: Outcome[], component: (i: number, value: Record<string, unknown>) => { id: string, reader: Reader } | null): Promise<Outcome[]> {
  if (!typeCheckOn(ctx.env)) return outcomes
  const saved = outcomes.map((o, i) => 'value' in o ? component(i, o.value) : null)
  const list = saved.filter(s => s !== null)
  if (!list.length) return outcomes
  const errors = await typeErrors(ctx.db, ctx.env, ctx.origin, list)
  return outcomes.map((o, i) => 'value' in o && saved[i] ? { ...o, value: { ...o.value, type_errors: errors[saved[i].id] } } : o)
}

function assertDistinct(ids: string[]) {
  const twice = ids.find((id, i) => ids.indexOf(id) !== i)
  if (twice) throw new ToolError(`Page ${twice} is listed twice; put its changes in one item.`)
}

/** Items per call. A request may make 1,000 D1 queries on Cloudflare's free plan; changing a page takes about 23, creating one about 30. */
const UPDATE_MAX = 40, CREATE_MAX = 25, UPLOAD_MAX = 10
/** Files the server downloads for one call are held in memory (128 MB in all). */
const BATCH_URL_SIZE = 10 * 1024 * 1024, DOWNLOADS = 3
/** Pages saved at once. */
const SAVES = 4

// ---- access ----
// Levels come from core/access: a capped token acts as a plain member of a workspace, a full one as its
// creator. Unreadable and missing look the same, so a token cannot probe for private pages.

const NOT_FOUND = 'Page not found (or in the trash).'

const readerCache = new WeakMap<Ctx, Map<string, Promise<Reader>>>()
/** The token resolved in one workspace, once per request. */
function readerIn(ctx: Ctx, workspaceId: string) {
  let m = readerCache.get(ctx)
  if (!m) readerCache.set(ctx, m = new Map())
  let r = m.get(workspaceId)
  if (!r) m.set(workspaceId, r = readerFor(ctx.db, ctx.actor, workspaceId))
  return r
}
/** The reader for the workspace a page lives in; call after the page is known to be readable. */
async function pageReader(ctx: Ctx, pageId: string) {
  const ws = await workspaceOf(ctx.db, pageId)
  if (!ws) throw new NotFound(NOT_FOUND)
  return readerIn(ctx, ws)
}
/**
 * The workspace an operation without a page acts in: the given one (id or alias), else the only one the token
 * reaches. A token reaching several must name one.
 */
async function spaceReader(ctx: Ctx, workspace?: string) {
  const list = await reachable(ctx)
  if (workspace) {
    const ws = await resolveWorkspace(ctx.db, workspace)
    if (!ws || !list.some(w => w.id === ws.id)) throw new NotFound(`Workspace "${workspace}" is not one this token reaches. list_workspaces shows them.`)
    return readerIn(ctx, ws.id)
  }
  if (list.length === 1) return readerIn(ctx, list[0].id)
  if (!list.length) throw new NotFound('This token reaches no workspace.')
  throw new ToolError(`This token reaches several workspaces; pass "workspace" (id or alias): ${list.map(w => `${w.name} (${w.alias ?? w.id})`).join(', ')}.`)
}
/** Operations that take a page refuse "workspace": the page already decides it. */
function noWorkspaceWithPage(workspace: string | undefined, pageArg: string) {
  if (workspace) throw new ToolError(`"workspace" is only for the top level; ${pageArg} already decides the workspace.`)
}

const reachCache = new WeakMap<Ctx, Promise<Reachable[]>>()
type Reachable = { id: string, name: string, icon: string | null, alias: string | null, emojiStyle: EmojiStyle, role: MemberRole }
/**
 * The workspaces the token reaches: those in its scope that its creator still belongs to, once per request.
 * Outside them nothing is readable, not even public pages (those are for the CMS and the public site); otherwise
 * a token connected to one page would escape its subtree through another workspace.
 */
function reachable(ctx: Ctx) {
  let p = reachCache.get(ctx)
  if (!p) reachCache.set(ctx, p = (async () => {
    // Not as the admin lists them: no workspace is created for a fresh account here.
    const mine = await ctx.db.select({ id: t.workspace.id, name: t.workspace.name, icon: t.workspace.icon, alias: t.workspace.alias, emojiStyle: t.workspace.emojiStyle, role: t.workspaceMember.role })
      .from(t.workspaceMember).innerJoin(t.workspace, eq(t.workspace.id, t.workspaceMember.workspaceId))
      .where(eq(t.workspaceMember.userId, ctx.actor.userId)).orderBy(asc(t.workspace.createdAt))
    const keep = await Promise.all(mine.map(w => tokenCovers(ctx.db, ctx.actor, w.id)))
    return mine.filter((_, i) => keep[i])
  })())
  return p
}
async function reaches(ctx: Ctx, workspaceId: string) {
  return (await reachable(ctx)).some(w => w.id === workspaceId)
}
async function levelOn(ctx: Ctx, pageId: string) {
  const [p] = await ctx.db.select({ deletedAt: t.page.deletedAt, workspaceId: t.page.workspaceId }).from(t.page).where(eq(t.page.id, pageId))
  if (!p || p.deletedAt || !await reaches(ctx, p.workspaceId)) return 0
  return pageLevel(ctx.db, await readerIn(ctx, p.workspaceId), pageId)
}
async function canRead(ctx: Ctx, pageId: string) {
  return await levelOn(ctx, pageId) >= VIEW
}
async function assertRead(ctx: Ctx, pageId: string) {
  if (!await canRead(ctx, pageId)) throw new NotFound(NOT_FOUND)
}
async function assertLevel(ctx: Ctx, pageId: string, need: number, what: string) {
  const level = await levelOn(ctx, pageId)
  if (level < VIEW) throw new NotFound(NOT_FOUND)
  if (level < need) throw new Forbidden(`${what} needs ${ACCESS[need]} access to the page; you have ${ACCESS[level]}.`)
}
/**
 * The page an agent means by an id, or by a slug in a workspace. Slugs belong to their workspace: with several in reach
 * and none named, never settle for the one that happens to have it, as it may not be the one meant.
 */
async function findPage(ctx: Ctx, idOrSlug: string, workspace?: string): Promise<string> {
  if (await canRead(ctx, idOrSlug)) return idOrSlug
  const list = await reachable(ctx)
  const named = workspace !== undefined || list.length < 2
  const spaces = named ? [{ id: (await spaceReader(ctx, workspace)).workspaceId }] : list
  const rows = (await Promise.all(chunk(spaces, 1).map(c => ctx.db.select({ id: t.page.id, title: t.page.title, workspaceId: t.page.workspaceId }).from(t.pageSlug)
    .innerJoin(t.page, eq(t.page.id, t.pageSlug.pageId))
    .where(and(inArray(t.pageSlug.workspaceId, c.map(w => w.id)), eq(t.pageSlug.slug, normalizeSlug(idOrSlug))))))).flat()
  const seen = await Promise.all(rows.map(p => canRead(ctx, p.id)))
  const found = rows.filter((_, i) => seen[i])
  if (!found.length) throw new NotFound(NOT_FOUND)
  if (!named) {
    const where = found.map(p => { const w = list.find(w => w.id === p.workspaceId)!; return `${w.name} (${w.alias ?? w.id}): ${p.title} (${p.id})` })
    throw new ToolError(`A slug needs its "workspace" (id or alias). Workspaces with a page at "${idOrSlug}": ${where.join(', ')}.`)
  }
  return found[0].id
}
/** The workspace of a page read, for the operations that ask for one. */
async function workspaceOut(ctx: Ctx, reader: Reader) {
  const w = (await reachable(ctx)).find(w => w.id === reader.workspaceId)!
  return { id: w.id, name: w.name, alias: w.alias }
}
const assertWrite = (ctx: Ctx, pageId: string) => assertLevel(ctx, pageId, EDIT, 'Changing this page')
/** A token's level in the workspace it was resolved in, by name. */
const capOf = (r: Reader) => r.publicOnly ? 'public' : TOKEN_CAPS[r.cap]
/** New top-level pages: owners and members of the workspace, through a token that is not tied to one page. */
function assertTopLevel(r: Reader) {
  if (r.scopePageId) throw new Forbidden('This token is connected to one page and cannot reach the top level.')
  if (r.publicOnly || r.cap < EDIT || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden(`Creating top-level pages needs an edit token of a workspace owner or member; yours has ${capOf(r)} access to this workspace.`)
}
// Files belong to the workspace; reading them is for its owners and members, adding them needs edit.
function assertFiles(r: Reader, write: boolean) {
  if (r.publicOnly || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden('Files are for owners and members of the workspace.')
  if (write && r.cap < EDIT) throw new Forbidden(`Adding files needs an edit or full token; yours has ${capOf(r)} access to this workspace.`)
}

/** Imports write anywhere in the workspace: a full token of an owner or member, not tied to one page. */
function assertImport(r: Reader) {
  if (r.scopePageId) throw new Forbidden('This token is connected to one page; importing needs a token for the whole workspace.')
  if (r.publicOnly || r.cap < FULL || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden(`Importing needs a full token of a workspace owner or member; yours has ${capOf(r)} access to this workspace.`)
}

// ---- references: what :page{#id} tokens point at, and what points here ----
// Bodies and text properties keep their :page{#id} tokens verbatim (rewriting them to titles would freeze the
// title as custom link text once written back); these maps say what each id is. Unreadable pages show as null.

const textMentions = (schema: CollectionSchema | null, props: Props) =>
  (schema?.properties ?? []).flatMap(d => d.type === 'text' && typeof props[d.id] === 'string' ? mentionedIds(props[d.id] as string) : [])

/** `reader`: the reader of the workspace the mentioning page lives in; pages elsewhere are not readable from it. */
async function mentionTitles(ctx: Ctx, reader: Reader, ids: string[]): Promise<Record<string, string | null>> {
  const uniq = [...new Set(ids)]
  const titles = await pageTitles(ctx.db, uniq)
  const seen = await permitted(ctx.db, reader, uniq)
  return Object.fromEntries(uniq.map(id => [id, seen.has(id) ? titles[id]?.title ?? null : null]))
}

async function inbound(ctx: Ctx, reader: Reader, pageId: string) {
  const back = await backlinks(ctx.db, pageId)
  const seen = await permitted(ctx.db, reader, [...back.links.map(p => p.id), ...back.relations.flatMap(r => r.pages.map(p => p.id))])
  const readable = async (list: { id: string, title: string }[]) => list.filter(p => seen.has(p.id)).map(p => ({ id: p.id, title: p.title }))
  const referenced_by = []
  for (const r of back.relations) {
    const pages = await readable(r.pages)
    if (pages.length) referenced_by.push({ collection: { id: r.collectionId, title: r.collectionTitle }, property: r.propertyName, pages })
  }
  return { backlinks: await readable(back.links), referenced_by }
}

// ---- property values: readable out, validated in ----

function readable(def: PropertyDef, v: PropValue | undefined, titles: Map<string, string>, origin: string): unknown {
  if (v === undefined || v === null) return null
  switch (def.type) {
    case 'select': return def.options?.find(o => o.id === v)?.name ?? null
    case 'multi_select': return listOf(v).map(id => def.options?.find(o => o.id === id)?.name).filter(Boolean)
    case 'relation': return listOf(v).map(id => ({ id, title: titles.get(id) ?? null }))
    case 'files': return listOf(v).map(id => ({ id, url: fileUrl(id, undefined, origin) }))
    default: return v
  }
}

/** Collects schema additions made while parsing (new select options), saved before the page itself. */
interface SchemaEdit { schema: CollectionSchema, base: string | undefined, changed: boolean, createOptions: boolean }

function parseValue(def: PropertyDef, input: unknown, edit?: SchemaEdit): PropValue | undefined {
  if (input === null) return undefined
  const err = (msg: string) => new ToolError(`Property "${def.name}" (${def.type}): ${msg}`)
  switch (def.type) {
    case 'text': case 'url': if (typeof input !== 'string') throw err('expected a string'); return input
    case 'number': if (typeof input !== 'number') throw err('expected a number'); return input
    case 'checkbox': if (typeof input !== 'boolean') throw err('expected true or false'); return input
    case 'date': {
      if (typeof input === 'string') return { start: input }
      const d = input as { start?: unknown, end?: unknown }
      if (typeof d?.start !== 'string') throw err('expected "YYYY-MM-DD" or { start, end }')
      return { start: d.start, ...(typeof d.end === 'string' ? { end: d.end } : {}) }
    }
    case 'select': case 'multi_select': {
      const names = def.type === 'select' ? [input] : input
      if (!Array.isArray(names) || names.some(n => typeof n !== 'string')) throw err(def.type === 'select' ? 'expected an option name' : 'expected an array of option names')
      const ids = (names as string[]).map(n => {
        const o = def.options?.find(o => o.name === n)
        if (o) return o.id
        if (!edit?.createOptions) throw err(`no option "${n}". Options: ${(def.options ?? []).map(o => o.name).join(', ') || '(none)'}. Pass create_missing_options: true to add it.`)
        // Same id and colour scheme as options created in the editor.
        const created = { id: 'o_' + ulid().toLowerCase(), name: n, color: OPTION_COLORS[(def.options?.length ?? 0) % OPTION_COLORS.length] }
        def.options = [...(def.options ?? []), created]
        edit.changed = true
        return created.id
      })
      return def.type === 'select' ? ids[0] : ids
    }
    case 'relation': case 'files': {
      if (!Array.isArray(input) || input.some(x => typeof x !== 'string')) throw err(`expected an array of ${def.type === 'relation' ? 'page' : 'file'} ids`)
      // Bodies, icons and covers write a file as upload:<id>; a files property stores the bare id, and one stored with
      // the prefix shows no image and does not count as using the file.
      return def.type === 'files' ? (input as string[]).map(fileId) : input as string[]
    }
  }
}
const fileId = (ref: string) => fileIdOf(ref) ?? dropExt(ref)

/** Files given for files properties must exist: a wrong id would be saved and show as a broken image. */
async function assertFilesKnown(db: DB, schema: CollectionSchema | undefined, patch: Record<string, unknown> | undefined) {
  const ids = [...new Set((schema?.properties ?? []).filter(d => d.type === 'files').flatMap(d => {
    const v = patch?.[d.name]
    return Array.isArray(v) ? v.filter(x => typeof x === 'string').map(fileId) : []
  }))]
  const known = new Set<string>()
  for (const c of chunk(ids, 1)) for (const f of await db.select({ id: t.file.id }).from(t.file).where(inArray(t.file.id, c))) known.add(f.id)
  const missing = ids.filter(id => !known.has(id))
  if (missing.length) throw new ToolError(`No such file: ${missing.join(', ')}. Use the id or ref (upload:<id>) from create_uploads or search_files.`)
}

function applyProps(edit: SchemaEdit | null, current: Props, patch: Record<string, unknown> | undefined): Props {
  if (!patch || !Object.keys(patch).length) return current
  if (!edit) throw new ToolError('This page is not in a collection, so it has no properties.')
  const next = { ...current }
  for (const [name, value] of Object.entries(patch)) {
    const def = edit.schema.properties.find(p => p.name === name)
    if (!def) throw new ToolError(`No property "${name}". Properties: ${edit.schema.properties.map(p => p.name).join(', ')}. Use add_properties to create one.`)
    const v = parseValue(def, value, edit)
    if (v === undefined) delete next[def.id]
    else next[def.id] = v
  }
  return next
}

async function schemaEdit(db: DB, collectionId: string | null | undefined, createOptions: boolean): Promise<SchemaEdit | null> {
  if (!collectionId) return null
  const col = await loadPage(db, collectionId)
  if (col.page.kind !== 'collection') return null
  return { schema: structuredClone(col.slots.schema ?? { properties: [] }), base: col.shas.schema, changed: false, createOptions }
}

/**
 * applyProps for one item of a list: options it adds are kept only when the whole item is valid, and later items
 * reuse them. Synchronous from start to end, so items prepared at the same time never see half of another's options.
 */
function applyItemProps(edit: SchemaEdit | null, current: Props, patch: Record<string, unknown> | undefined, check: (props: Props, added: boolean) => void): Props {
  const trial = edit && { ...edit, schema: edit.createOptions ? structuredClone(edit.schema) : edit.schema, changed: false }
  const props = applyProps(trial, current, patch)
  check(props, !!trial?.changed)
  if (edit && trial?.changed) { edit.schema = trial.schema; edit.changed = true }
  return props
}

const ICON_HINT = 'An emoji, an image URL, or upload:<id>. Icons are square: upload:<id>#xywh=percent:<x>,<y>,<w>,<h> shows that part of the picture, in percent of its width and height; keep it when you see one'

type Look = { icon?: string | null, cover?: string | null, description?: string | null }
/** Sets the given icon, cover and description in place; null (or an empty description) removes one. */
function setLook(props: Props, { icon, cover, description }: Look) {
  for (const [key, v] of [[SYS.icon, icon], [SYS.cover, cover], [SYS.description, description === '' ? null : description]] as const) {
    if (v === null) delete props[key]
    else if (v !== undefined) props[key] = v
  }
}

/**
 * Persist schema additions on the collection as its own revision, before the member pages are saved; against the
 * schema as it was read, so a concurrent change of structure is a conflict rather than overwritten.
 */
async function saveSchema(ctx: Ctx, collectionId: string, edit: SchemaEdit, comment: string) {
  try {
    await savePage(ctx.db, collectionId, { userId: ctx.userId, base: { schema: edit.base ?? '' }, slots: { schema: edit.schema }, source: ctx.source, comment })
  } catch (e) {
    if (conflictOf(e)?.conflict) throw new HttpError(409, 'The collection\'s properties changed meanwhile, so the new options were not added. Try again.')
    throw e
  }
}

const relationIdsOf = (schema: CollectionSchema, props: Props) =>
  schema.properties.filter(p => p.type === 'relation').flatMap(p => (props[p.id] as string[] | undefined) ?? [])

/** Relation targets' titles for many rows in one lookup, instead of one per row. */
/** Relation values may hold any page id; targets the reader may not see keep their id and show no title. */
async function relationTitles(db: DB, reader: Reader, schema: CollectionSchema, rows: Props[]) {
  const ids = [...new Set(rows.flatMap(p => relationIdsOf(schema, p)))]
  const seen = await permitted(db, reader, ids)
  return new Map(Object.entries(await pageTitles(db, ids.filter(id => seen.has(id)))).map(([id, r]) => [id, r.title]))
}

function readableProps(schema: CollectionSchema, props: Props, titles: Map<string, string>, origin: string) {
  return Object.fromEntries(schema.properties.map(p => [p.name, readable(p, props[p.id], titles, origin)]))
}

async function propsOut(db: DB, reader: Reader, schema: CollectionSchema | null, props: Props, origin: string) {
  if (!schema) return null
  return readableProps(schema, props, await relationTitles(db, reader, schema, [props]), origin)
}

/** Root → page titles. A readable page may sit under private ones: those show as "…", as the CMS hides them. */
async function path(db: DB, reader: Reader, id: string) {
  const chain: { id: string, title: string }[] = []
  let cur: string | null = id
  for (let guard = 0; cur && guard < 50; guard++) {
    const [p] = await db.select({ title: t.page.title, parentId: t.page.parentId }).from(t.page).where(eq(t.page.id, cur))
    if (!p) break
    chain.unshift({ id: cur, title: p.title || '未命名' })
    cur = p.parentId
  }
  const seen = await permitted(db, reader, chain.map(p => p.id))
  return chain.map(p => seen.has(p.id) ? p.title : '…').join(' / ')
}

// ---- addresses ----

const adminUrl = (ctx: Ctx, pageId: string) => `${ctx.origin}/p/${pageId}`
async function publicUrl(ctx: Ctx, pageId: string) {
  const p = await publicPath(ctx.db, pageId)
  return p ? ctx.origin + p : null
}

// ---- collection structure: properties and views by name ----
// Each change of structure is a revision of its own (forceNew): coalesced into one, the history would name only one
// of them.

const PROP_TYPES = Object.keys(PROP_TYPE_LABEL) as [PropType, ...PropType[]]
const SYSTEM_TERMS: Record<string, string> = { title: SYS.title, ...Object.fromEntries(SYSTEM_FIELDS.map(f => [f.term, f.id])) }
const SYSTEM_NAMES: Record<string, string> = Object.fromEntries(Object.entries(SYSTEM_TERMS).map(([k, v]) => [v, k]))
/** Gallery covers not taken from a property: each member's first body image, or its page cover (else that image). */
const BODY_COVER = '@body', PAGE_COVER = '@page'
const COVER_IN: Record<string, string> = { [BODY_COVER]: COVER_FROM_BODY, [PAGE_COVER]: COVER_FROM_PAGE }
const COVER_OUT: Record<string, string> = { [COVER_FROM_BODY]: BODY_COVER, [COVER_FROM_PAGE]: PAGE_COVER }

const newPropId = () => 'p_' + ulid().toLowerCase()
const newOptionId = () => 'o_' + ulid().toLowerCase()
const newViewId = () => 'v_' + ulid().toLowerCase()

const propertyInput = {
  name: z.string().min(1),
  type: z.enum(PROP_TYPES),
  options: z.array(z.string()).optional().describe('select / multi_select: initial option names'),
  target_collection_id: z.string().optional().describe('relation: the collection it points to'),
  multiple: z.boolean().optional().describe('relation: allow several targets (default true)'),
}
type PropertyIn = { name: string, type: PropType, options?: string[], target_collection_id?: string, multiple?: boolean }

const filterValue = z.union([z.string(), z.number(), z.boolean()])
const viewTerms = {
  filters: z.array(z.object({
    property: z.string(),
    op: z.enum(['is', 'is_not', 'contains', 'empty', 'not_empty', 'gt', 'lt']),
    value: z.union([filterValue, z.array(filterValue)]).optional().describe(`"is", "is_not" and "contains" also take a list (up to ${MAX_FILTER_VALUES}): any of the values, or for "is_not" none of them`),
  })),
  sorts: z.array(z.object({ property: z.string(), direction: z.enum(['asc', 'desc']).optional().describe('Default asc') })),
}
type FilterValue = string | number | boolean
type FilterIn = { property: string, op: FilterOp, value?: FilterValue | FilterValue[] }
type SortIn = { property: string, direction?: 'asc' | 'desc' }

async function loadCollection(db: DB, id: string) {
  const col = await loadPage(db, id)
  if (col.page.kind !== 'collection') throw new ToolError('Not a collection.')
  return col
}

function propByName(schema: CollectionSchema, name: string) {
  const def = schema.properties.find(p => p.name === name)
  if (!def) throw new ToolError(`No property "${name}". Properties: ${schema.properties.map(p => p.name).join(', ') || '(none)'}.`)
  return def
}

type FileIn = { url?: string, referer?: string, name?: string, mime?: string, size?: number, sha256?: string }
type NewPageIn = { title: string, markdown?: string, properties?: Record<string, unknown>, icon?: string, cover?: string, description?: string, content_model?: ContentModel }
type PageEditIn = Look & {
  page_id: string, base: Record<string, string>, title?: string, edits?: { old_text: string, new_text: string, replace_all?: boolean }[], markdown?: string,
  properties?: Record<string, unknown>, slugs?: string[], access?: 'inherit' | typeof ACCESS[number], public?: boolean | 'inherit',
}

async function assertCollectionTarget(ctx: Ctx, id: string) {
  if (!await canRead(ctx, id) || !(await getCollectionSchema(ctx.db, id))) throw new ToolError('target_collection_id is not a collection.')
}

/** A definition for a new property, with ids and colours as the editor makes them. */
async function newPropertyDef(ctx: Ctx, p: PropertyIn): Promise<PropertyDef> {
  if (p.type === 'relation') {
    if (!p.target_collection_id) throw new ToolError(`Relation "${p.name}" needs target_collection_id.`)
    await assertCollectionTarget(ctx, p.target_collection_id)
  }
  return {
    id: newPropId(), name: p.name, type: p.type,
    ...(p.type === 'select' || p.type === 'multi_select' ? { options: [...new Set(p.options ?? [])].map((n, i) => ({ id: newOptionId(), name: n, color: OPTION_COLORS[i % OPTION_COLORS.length] })) } : {}),
    ...(p.type === 'relation' ? { target: p.target_collection_id, multiple: p.multiple ?? true } : {}),
  }
}

function defOut(d: PropertyDef) {
  return {
    name: d.name, type: d.type,
    ...(d.options ? { options: d.options.map(o => ({ name: o.name, color: o.color })) } : {}),
    ...(d.type === 'relation' ? { target_collection_id: d.target ?? null, multiple: !!d.multiple } : {}),
    ...(d.internal ? { internal: true } : {}),
  }
}

type OptionIn = { name: string, color?: string, rename_from?: string }
/** The full option list as given: existing options keep their id (matched by rename_from, else by name). */
function mergeOptions(current: SelectOption[], list: OptionIn[]): SelectOption[] {
  const seen = new Set<string>()
  for (const o of list) {
    if (seen.has(o.name)) throw new ToolError(`Option "${o.name}" is listed twice.`)
    seen.add(o.name)
  }
  const renamed = new Set(list.flatMap(o => o.rename_from === undefined ? [] : [o.rename_from]))
  const claimed = new Set<string>()
  return list.map((o, i) => {
    const old = o.rename_from !== undefined
      ? current.find(c => c.name === o.rename_from)
      : current.find(c => c.name === o.name && !renamed.has(c.name))
    if (o.rename_from !== undefined && !old) throw new ToolError(`No option "${o.rename_from}" to rename. Options: ${current.map(c => c.name).join(', ') || '(none)'}.`)
    if (old && claimed.has(old.id)) throw new ToolError(`Option "${old.name}" is renamed twice.`)
    if (old) claimed.add(old.id)
    return { id: old?.id ?? newOptionId(), name: o.name, color: o.color ?? old?.color ?? OPTION_COLORS[i % OPTION_COLORS.length] }
  })
}

/** `list` with the item `id` moved to `position` (clamped); unchanged without one. */
function moveTo<T extends { id: string }>(list: T[], id: string, position: number | undefined) {
  const item = list.find(x => x.id === id)
  if (position === undefined || !item) return list
  const rest = list.filter(x => x.id !== id)
  rest.splice(Math.min(position, rest.length), 0, item)
  return rest
}

/** A filter or sort term: a property by name, "title" or "images" (and "created", "updated" for sorts). */
function termOf(schema: CollectionSchema, name: string, sortable: boolean): { id: string, def?: PropertyDef } {
  const sys = SYSTEM_TERMS[name]
  if (sys && (sortable || sys === SYS.title || sys === SYS_IMAGES)) return { id: sys, def: SYSTEM_FIELDS.find(f => f.id === sys) }
  const def = schema.properties.find(d => d.name === name)
  if (!def) throw new ToolError(`Unknown property "${name}". Properties: ${['title', 'images', ...schema.properties.map(d => d.name)].join(', ')}.`)
  return { id: def.id, def }
}

export function filtersIn(schema: CollectionSchema, filters: FilterIn[]): ViewFilter[] {
  return filters.map(f => {
    const { id, def } = termOf(schema, f.property, false)
    if ((f.op === 'gt' || f.op === 'lt') && def?.type !== 'number') throw new ToolError(`"${f.op}" compares numbers; "${f.property}" is ${def?.type ?? 'the title'}.`)
    if (f.value === undefined || f.op === 'empty' || f.op === 'not_empty') return { property: id, op: f.op }
    // Values hold option ids; the API speaks option names.
    const stored = (value: FilterValue) => {
      if (!def?.options || (f.op !== 'is' && f.op !== 'is_not') || value === '') return value
      const opt = def.options.find(o => o.name === String(value))
      if (!opt) throw new ToolError(`"${f.property}" has no option "${value}". Options: ${def.options.map(o => o.name).join(', ')}.`)
      return opt.id
    }
    if (!Array.isArray(f.value)) return { property: id, op: f.op, value: stored(f.value) }
    if (!ANY_OF_OPS.has(f.op)) throw new ToolError(`"${f.op}" takes one value, not a list.`)
    const values = [...new Set(f.value.map(stored))]
    if (values.length > MAX_FILTER_VALUES) throw new ToolError(`A filter takes at most ${MAX_FILTER_VALUES} values; "${f.property}" has ${values.length}.`)
    return { property: id, op: f.op, value: values.length === 1 ? values[0] : values }
  })
}

const sortsIn = (schema: CollectionSchema, sorts: SortIn[]): ViewSort[] =>
  sorts.map(s => ({ property: termOf(schema, s.property, true).id, direction: s.direction ?? 'asc' }))

/** A view as the API speaks it: properties and options by name. */
export function viewOut(schema: CollectionSchema, v: ViewDef) {
  const defs = new Map(schema.properties.map(p => [p.id, p]))
  const term = (id: string) => SYSTEM_NAMES[id] ?? defs.get(id)?.name ?? null
  return {
    id: v.id, name: v.name, type: v.type,
    filters: v.filters.map(f => {
      const named = (v: unknown) => (f.op === 'is' || f.op === 'is_not') && defs.get(f.property)?.options?.find(o => o.id === v)?.name || v
      return { property: term(f.property), op: f.op, ...(f.value !== undefined ? { value: Array.isArray(f.value) ? f.value.map(named) : named(f.value) } : {}) }
    }),
    sorts: v.sorts.map(s => ({ property: term(s.property), direction: s.direction })),
    columns: columnsOf(v, schema).map(d => d.term ?? d.name),
    ...(v.type === 'gallery' ? { cover: v.cover ? COVER_OUT[v.cover] ?? defs.get(v.cover)?.name ?? null : null } : {}),
    ...(v.type === 'board' ? { group_by: boardGroup(v, schema)?.name ?? null } : {}),
  }
}

/** A view by id, or by name when that names exactly one. */
function viewByRef(views: ViewDef[], ref: string) {
  const byId = views.find(v => v.id === ref)
  if (byId) return byId
  const named = views.filter(v => v.name === ref)
  if (named.length > 1) throw new ToolError(`Several views are named "${ref}"; pass its id: ${named.map(v => v.id).join(', ')}.`)
  if (!named.length) throw new ToolError(`No view "${ref}". Views: ${views.map(v => `${v.name} (${v.id})`).join(', ') || '(none)'}.`)
  return named[0]
}

// ---- history ----

/** A moment given by the caller. The zone is required: a bare date would silently mean UTC. */
function momentIn(name: string, value: string) {
  const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/i.test(value) ? Date.parse(value) : NaN
  if (Number.isNaN(at)) throw new ToolError(`"${name}" must be a date and time with a time zone, like 2026-01-02T23:59:59+08:00.`)
  return at
}

const iso = (at: number) => new Date(at).toISOString()

function versionOut(v: Version, currentId: string | null) {
  return {
    version_id: v.id, saved_at: iso(v.updatedAt),
    // Saves close together share a version, so it may cover a stretch of time.
    ...(v.updatedAt !== v.createdAt ? { first_saved_at: iso(v.createdAt) } : {}),
    by: v.user, via: botNameOf(v.source), ...(v.comment ? { comment: v.comment } : {}), body_change: v.delta, current: v.id === currentId,
  }
}

/** Page settings kept among the properties, by the names read_page and update_pages use. */
const SETTING_NAMES: Record<string, string> = {
  [SYS.title]: 'title', [SYS.slugs]: 'slugs', [SYS.access]: 'access', [SYS.public]: 'public', [SYS.icon]: 'icon', [SYS.cover]: 'cover',
  [SYS.description]: 'description', [SYS.contentModel]: 'content_model', [SYS.style]: 'style', [SYS.styleScope]: 'style_scope', [SYS.canvas]: 'canvas_look',
  [SYS.copyable]: 'copyable', [SYS.copiedFrom]: 'copied_from', [SYS.foreign]: 'awaits_review',
}

/** Like `readable`, for a value written under an older definition: an option deleted since still shows as something. */
function readableThen(def: PropertyDef, v: PropValue | undefined, titles: Map<string, string>, origin: string): unknown {
  if (v === undefined || v === null || (def.type !== 'select' && def.type !== 'multi_select')) return readable(def, v, titles, origin)
  const names = listOf(v).map(id => def.options?.find(o => o.id === id)?.name ?? `(unknown option ${id})`)
  return def.type === 'select' ? names[0] ?? null : names
}

/** One version's settings and property values, read with the collection's definitions of today. */
function propsThen(schema: CollectionSchema | null, props: Props, titles: Map<string, string>, origin: string) {
  const settings: Record<string, unknown> = {}, properties: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props)) {
    const def = schema?.properties.find(p => p.id === k)
    if (SETTING_NAMES[k]) settings[SETTING_NAMES[k]] = v
    else if (def) properties[def.name] = readableThen(def, v, titles, origin)
    else if (!k.startsWith('sys.')) properties[`(deleted property ${k})`] = v
  }
  return { settings, properties }
}

function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, { from: unknown, to: unknown }> = {}
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[k] ?? null, to = after[k] ?? null
    if (JSON.stringify(from) !== JSON.stringify(to)) out[k] = { from, to }
  }
  return Object.keys(out).length ? out : undefined
}

const definitionsText = (s: SlotsPayload) => s.schema ? JSON.stringify(s.schema.properties.map(defOut), null, 1) : ''
const viewsText = (s: SlotsPayload) => s.views ? JSON.stringify(s.views.map(v => viewOut(s.schema ?? { properties: [] }, v)), null, 1) : ''
const TOO_DIFFERENT = '(too different to compare line by line; read the version with "full": true)'

// ---- server ----

type OpResult = { content: { type: 'text', text: string }[], isError?: boolean }
/** `httpOnly`: offered at /api/v1 but not as an MCP tool (bulk operations for scripts, no use to an agent). */
export interface Op { name: string, config: { description: string, inputSchema: Record<string, z.ZodType>, annotations?: Record<string, boolean> }, cb: (args: any) => Promise<OpResult>, httpOnly?: boolean }

/** Every operation, shared by the MCP server and the /api/v1 HTTP transport. */
function buildOps(ctx: Ctx): Op[] {
  const { db } = ctx
  const ops: Op[] = []
  /** For a page whose save conflicted on its properties: what it holds now in the fields the edit gave, and a base to retry with. */
  async function conflictNow(item: PageEditIn, e: unknown) {
    const c = conflictOf(e)
    if (!c?.conflict || c.roles?.includes('main')) return undefined
    const p = await loadPage(db, item.page_id)
    const props = p.slots.props ?? {}
    const schema = p.page.parentId ? await getCollectionSchema(db, p.page.parentId) : null
    const values = item.properties ? await propsOut(db, await pageReader(ctx, item.page_id), schema, props, ctx.origin) : null
    return {
      conflict: true,
      current: {
        ...(item.title !== undefined ? { title: p.page.title } : {}), ...(item.slugs !== undefined ? { slugs: slugsOf(props) } : {}),
        ...(item.icon !== undefined ? { icon: props[SYS.icon] ?? null } : {}), ...(item.cover !== undefined ? { cover: props[SYS.cover] ?? null } : {}),
        ...(item.description !== undefined ? { description: props[SYS.description] ?? null } : {}),
        ...(values ? { properties: Object.fromEntries(Object.keys(item.properties!).filter(k => k in values).map(k => [k, values[k]])) } : {}),
      },
      // Only the properties' part is new: a body the agent has not seen must still conflict.
      base: { ...item.base, ...(p.shas.props ? { props: p.shas.props } : {}) },
    }
  }

  const server = { registerTool: (name: string, config: Op['config'], cb: Op['cb'], httpOnly?: boolean) => {
    // Refused before it starts: some operations fetch or check a lot before they write, or only sign a ticket for it.
    const write: Op['cb'] = async args => { const state = readOnlyOf(ctx.env); return state ? refuse(state) : cb(args) }
    ops.push({ name, config, cb: config.annotations?.readOnlyHint ? cb : write, httpOnly })
  } }

  server.registerTool('search', {
    description: 'Full-text search over page titles, bodies and text properties. Returns the total number of matches you can see, and a page of hits with ids, titles, paths, body_length, last update and a snippet in plain words (the opening of the page when its title holds every term, else the matching text; text properties count as part of the page). Snippets write a mentioned page as its title, or 未知页面 when you may not see it, and an image as [图片：its alt text]. "under" limits it to the pages below one page. Page with limit/offset.',
    inputSchema: { query: z.string().min(1), under: z.string().optional().describe('Only search the pages below this page (its descendants)'), limit: z.number().int().min(1).max(50).optional(), offset: z.number().int().min(0).optional(), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
    annotations: { readOnlyHint: true },
  }, ({ query, under, limit, offset, workspace }) => run(async () => {
    if (under) { noWorkspaceWithPage(workspace, 'under'); await assertRead(ctx, under) }
    const reader = under ? await pageReader(ctx, under) : await spaceReader(ctx, workspace)
    const r = await search(db, reader, query, { limit: limit ?? 20, offset: offset ?? 0, under })
    return { total: r.total, offset: offset ?? 0, hits: await Promise.all(r.hits.map(async h => ({ id: h.id, title: h.title, kind: h.kind, path: await path(db, reader, h.id), snippet: h.snippet, body_length: h.bodyLength, updated_at: new Date(h.updatedAt).toISOString() }))) }
  }))

  server.registerTool('read_syntax', {
    description: 'How to write a page body, one reference per content model. Ask for the ones you are about to write, not all of them.',
    inputSchema: { topics: z.array(z.enum(SYNTAX_TOPICS)).min(1).optional().describe('"markdown" (the default when left out): links, directives, callouts, columns, views, media, embedding pages. "tsx": React component pages. "css": style pages and theme variables. "canvas": whiteboards') },
    annotations: { readOnlyHint: true },
  }, ({ topics = ['markdown'] }: { topics?: (typeof SYNTAX_TOPICS)[number][] }) => run(async () => [...new Set(topics)].map(t => SYNTAX[t]).join('\n')))

  const fileOut = (f: { id: string, name: string, mime: string, size: number, width?: number | null, height?: number | null }) =>
    ({ id: f.id, ref: fileRef(f), name: f.name, mime: f.mime, size: f.size, width: f.width ?? null, height: f.height ?? null, url: fileUrl(f.id, undefined, ctx.origin) })

  server.registerTool('search_files', {
    description: 'Find uploaded files by name. Returns each file\'s ref (upload:<id>.<ext>) to write into a page, plus type, size and image dimensions.',
    inputSchema: { query: z.string().optional(), kind: z.enum(['image', 'other']).optional(), limit: z.number().int().min(1).max(50).optional(), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
    annotations: { readOnlyHint: true },
  }, ({ query, kind, limit, workspace }) => run(async () => {
    const reader = await spaceReader(ctx, workspace)
    assertFiles(reader, false)
    const r = await listFiles(db, reader.workspaceId, { q: query, kind, limit: limit ?? 20 })
    return { matched: r.matched, files: r.files.map(fileOut) }
  }))

  server.registerTool('create_uploads', {
    description: [
      `Add up to ${UPLOAD_MAX} files in one call. Give each either "url" or "name"+"mime"+"size"+"sha256".`,
      'url: an http(s) URL the server downloads (so pages\' images elsewhere can be copied here directly), or a data: URL (only for small files; every character costs you output). The result has the file.',
      'name/mime/size/sha256 (hex SHA-256 of the exact bytes): if that content is already stored, the result has the existing file; otherwise a link valid for 10 minutes. Upload with `curl -T <path> "<upload_url>"`, several in one command; each response is the file.',
      'Photos and videos are stored without what tells place, time and camera (EXIF and the like) unless the workspace is set to keep it, so size and hash may differ from what you sent.',
      'Identical content is stored once. Limit 50 MB per file, 10 MB for each url when the call has several. Results come in the order given. Write the returned refs into pages with update_pages, e.g. ![](upload:<id>.png).',
    ].join('\n'),
    inputSchema: {
      files: z.array(z.object({
        url: z.string().optional(),
        referer: z.url({ protocol: /^https?$/ }).max(2048).optional().describe('With url: sent as the Referer header, for image hosts that refuse downloads (403) coming from outside their own site'),
        name: z.string().min(1).max(200).optional().describe('File name; optional with url'), mime: z.string().optional(),
        size: z.number().int().min(1).max(MAX_SIZE).optional(), sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
      })).min(1).max(UPLOAD_MAX),
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)'),
    },
  }, ({ files, workspace }: { files: FileIn[], workspace?: string }) => run(async () => {
    const reader = await spaceReader(ctx, workspace)
    assertFiles(reader, true)
    const ws = reader.workspaceId
    const max = files.filter(f => f.url).length > 1 ? BATCH_URL_SIZE : MAX_SIZE
    // Stored one at a time: two items with the same bytes would otherwise both be inserted, and the second fail.
    let storing: Promise<unknown> = Promise.resolve()
    const inTurn = <T>(store: () => Promise<T>) => {
      const p = storing.then(store)
      storing = p.catch(() => {})
      return p
    }
    return batchOut(await eachItem(files, DOWNLOADS, f => f.url ? { url: f.url.startsWith('data:') ? f.url.slice(0, 40) + '…' : f.url } : { name: f.name }, async ({ url, referer, name, mime, size, sha256 }) => {
      const given = name?.replace(/[\\/]/g, '_')
      if (url) {
        const f = await fetchUrl(url, max, referer)
        return { file: fileOut(await inTurn(() => uploadFile(db, ctx.files.bucket, ws, f.data, given ?? f.name, f.mime))) }
      }
      if (!given || !size || !sha256) throw new ToolError('Give either url, or name, mime, size and sha256.')
      const existing = await inTurn(() => reuseFile(db, ctx.files.bucket, ws, sha256, given))
      if (existing) return { existing: true, file: fileOut(existing) }
      const { ticket, exp } = await signUpload(ctx.files.secret, { name: given, mime: mime || 'application/octet-stream', size, sha256, workspaceId: ws })
      const upload_url = `${ctx.origin}/api/uploads/${ticket}`
      return { upload_url, method: 'PUT', expires_at: new Date(exp).toISOString(), curl: `curl -T <path> "${upload_url}"` }
    }))
  }))

  server.registerTool('list_children', {
    description: 'List the child pages of a page (omit page_id for the top level of a workspace, or your connected page), with each one\'s description and number of children. Collections list their member pages. Returns "total"; page through with limit and offset. depth 2 or 3 also lists their children ("subpages", nested) in one call, up to 200 pages in all; collections are not expanded below the first level, and a page whose children were cut off says so.',
    inputSchema: {
      page_id: z.string().optional(), limit: z.number().int().positive().max(500).optional().describe('Default 100'), offset: z.number().int().min(0).optional(),
      depth: z.number().int().min(1).max(3).optional().describe('Levels to list, default 1'),
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)'),
    },
    annotations: { readOnlyHint: true },
  }, ({ page_id, limit, offset, depth, workspace }) => run(async () => {
    if (page_id) { noWorkspaceWithPage(workspace, 'page_id'); await assertRead(ctx, page_id) }
    const reader = page_id ? await pageReader(ctx, page_id) : await spaceReader(ctx, workspace)
    // Access filters run in SQL, so limit/offset page what the token may read.
    const scope = reader.scopePageId
    const where = and(
      page_id ? eq(t.page.parentId, page_id) : scope ? eq(t.page.id, scope) : and(isNull(t.page.parentId), eq(t.page.workspaceId, reader.workspaceId)), isNull(t.page.deletedAt),
      accessWhere(reader, VIEW, 'page', page_id ? { childrenOf: page_id } : !!scope),
    )
    const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(t.page).where(where)
    const top = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind }).from(t.page)
      .where(where).orderBy(asc(t.page.sortKey)).limit(limit ?? 100).offset(offset ?? 0)

    type Row = typeof top[number]
    type Out = { id: string, title: string, kind: string, description?: string, children: number, subpages?: Out[], truncated?: true }
    const rows: Row[][] = [top]
    let budget = TREE_MAX - top.length
    /** Pages some of whose children did not fit. */
    const cut = new Set<string>()
    // Deeper levels, one query per level; collections keep their members to themselves.
    for (let level = 1; level < (depth ?? 1) && budget > 0; level++) {
      const parents = rows[level - 1].filter(r => r.kind !== 'collection').map(r => r.id)
      if (!parents.length) break
      const next: Row[] = []
      for (const c of chunk(parents, 1)) {
        next.push(...await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind }).from(t.page)
          .where(and(inArray(t.page.parentId, c), isNull(t.page.deletedAt), accessWhere(reader, VIEW, 'page', true))).orderBy(asc(t.page.sortKey)))
      }
      for (const r of next.slice(budget)) cut.add(r.parentId!)
      rows.push(next.slice(0, budget))
      budget -= next.length
    }
    const all = rows.flat()
    const ids = all.map(r => r.id)
    const counts = new Map<string | null, number>()
    const descriptions = new Map<string, string>()
    for (const c of chunk(ids, 1)) {
      for (const k of await db.select({ parentId: t.page.parentId, n: sql<number>`count(*)` }).from(t.page)
        .where(and(inArray(t.page.parentId, c), isNull(t.page.deletedAt))).groupBy(t.page.parentId)) counts.set(k.parentId, k.n)
      for (const d of await db.select({ pageId: t.propValue.pageId, text: t.propValue.valueText }).from(t.propValue)
        .where(and(inArray(t.propValue.pageId, c), eq(t.propValue.propertyId, SYS.description)))) if (d.text) descriptions.set(d.pageId, d.text)
    }
    const listed = new Map<string, Row[]>()
    for (const r of rows.slice(1).flat()) listed.set(r.parentId!, [...listed.get(r.parentId!) ?? [], r])
    const out = (r: Row, level: number): Out => {
      const n = counts.get(r.id) ?? 0
      const below = listed.get(r.id) ?? []
      const wanted = level < (depth ?? 1) && r.kind !== 'collection' && n > 0
      // Its level was fetched (rows holds one array per level), unless the budget ran out first.
      const fetched = level < rows.length
      return {
        id: r.id, title: r.title, kind: r.kind, ...(descriptions.has(r.id) ? { description: descriptions.get(r.id) } : {}), children: n,
        ...(wanted && fetched ? { subpages: below.map(b => out(b, level + 1)) } : {}),
        ...(wanted && (!fetched || cut.has(r.id)) ? { truncated: true as const } : {}),
      }
    }
    return { total, children: top.map(r => out(r, 1)) }
  }))

  server.registerTool('read_page', {
    description: 'Read a page by its id or slug: title, workspace, path, its admin url (and public_url when published), who changed it last and when, properties by name, markdown body (TSX source when content_model is "tsx", one JSON object per line when it is "canvas"), and the "base" to pass to update_pages. With outline: true, the body is left out for its headings (# to ###) and its lead (the text before the first heading), both in plain words as in search, and its body_length: read that first when a page may be long. For a collection, also its property definitions and views; for any other page, "embed": how to embed it, the params it takes (from its :param directives or its TSX Props interface) and whether it takes content. For a canvas with lines that hold no valid item, "unreadable_lines": they stay in the body but are not shown until repaired.',
    inputSchema: { page_id: z.string().describe('Page id, or one of its slugs together with "workspace"'), workspace: z.string().optional().describe('With a slug: its workspace (id or alias); needed when your token reaches several'), outline: z.boolean().optional().describe('Headings, lead and body_length instead of the whole body') },
    annotations: { readOnlyHint: true },
  }, ({ page_id: idOrSlug, workspace, outline }) => run(async () => {
    const page_id = await findPage(ctx, idOrSlug, workspace)
    const reader = await pageReader(ctx, page_id)
    const p = await loadPage(db, page_id)
    const col = await parentCollection(db, p.page)
    const schema = col ? await getCollectionSchema(db, col.id) : null
    const body = p.slots.main ?? ''
    const model = contentModelOf(p.slots.props)
    const canvas = model === 'canvas' ? parseCanvas(body) : null
    const [last] = p.page.latestRevId ? await db.select({ at: t.revision.updatedAt, by: t.user.name }).from(t.revision)
      .leftJoin(t.user, eq(t.user.id, t.revision.userId)).where(eq(t.revision.id, p.page.latestRevId)) : []
    return {
      id: page_id, kind: p.page.kind, title: p.page.title, workspace: await workspaceOut(ctx, reader), path: await path(db, reader, page_id),
      updated_at: new Date(last?.at ?? p.page.updatedAt).toISOString(), updated_by: last?.by ?? null,
      url: adminUrl(ctx, page_id), public_url: await publicUrl(ctx, page_id),
      access: { members: ACCESS[p.page.memberAccess], members_setting: ownAccess(p.slots.props ?? {}) ?? 'inherit', public: p.page.isPublic, public_setting: ownPublic(p.slots.props ?? {}) ?? 'inherit', yours: ACCESS[await levelOn(ctx, page_id)] },
      slugs: slugsOf(p.slots.props ?? {}), collection: col?.id ?? null,
      icon: (p.slots.props ?? {})[SYS.icon] ?? null, cover: (p.slots.props ?? {})[SYS.cover] ?? null,
      description: (p.slots.props ?? {})[SYS.description] ?? null,
      properties: await propsOut(db, reader, schema, p.slots.props ?? {}, ctx.origin),
      ...(p.page.kind === 'collection' ? {
        property_definitions: (p.slots.schema?.properties ?? []).map(defOut),
        views: (p.slots.views ?? []).map(v => viewOut(p.slots.schema ?? { properties: [] }, v)),
      } : {}),
      content_model: model,
      ...(p.page.kind === 'collection' || canvas ? {} : { embed: embedOut(page_id, model, body) }),
      ...(canvas?.problems.length ? { unreadable_lines: canvas.problems } : {}),
      ...(model === 'tsx' ? { code_review: { approved: (await approvalOf(db, page_id))?.contentSha1 === p.shas.main } } : {}),
      ...(outline
        ? (model !== 'markdown' ? { body_length: charCount(body) } : await outlineOf(db, reader, body))
        : { markdown: body, mentions: await mentionTitles(ctx, reader, [...(canvas ? canvasRefs(canvas) : extractRefs(body)).pages, ...textMentions(schema, p.slots.props ?? {})]) }),
      ...await inbound(ctx, reader, page_id),
      base: p.shas,
    }
  }))

  server.registerTool('recent_changes', {
    description: 'What changed lately in a workspace, newest first: when, which page (id, title, path, state), the action (create, edit, rollback, move, delete, restore, purge, access), who, and how many characters the body grew or shrank by. "by" is the person; "via" names the token or connected app the change came through, null when they made it themselves in the admin. Tokens act for a person, so your own edits carry that person\'s name too. Saves close together are one entry. "version_id" can be passed to page_history to see the change. Pass "next" back as "cursor" for older entries.',
    inputSchema: {
      who: z.enum(['people', 'bots']).optional().describe('Only changes people made in the admin, or only those made through tokens and connected apps'),
      since: z.string().optional().describe('Only changes from this moment on: date and time with a time zone, like 2026-01-02T00:00:00+08:00'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 30'),
      cursor: z.string().optional(),
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)'),
    },
    annotations: { readOnlyHint: true },
  }, ({ who, since, limit, cursor, workspace }: { who?: 'people' | 'bots', since?: string, limit?: number, cursor?: string, workspace?: string }) => run(async () => {
    if (cursor !== undefined && !/^\d+_\w+$/.test(cursor)) throw new ToolError('"cursor" must be the "next" of an earlier answer.')
    const from = since === undefined ? undefined : momentIn('since', since)
    const reader = await spaceReader(ctx, workspace)
    const { rows, next } = await recentChanges(db, reader, { who: who && (who === 'bots' ? 'bot' : 'other'), since: from, limit: limit ?? 30, before: cursor })
    const chains = await ancestorChains(db, reader, [...new Set(rows.filter(r => r.state === 'live').map(r => r.pageId))])
    const parent = (r: typeof rows[number], id: string | null | undefined) => id ? { id, title: r.parents[id] ?? null } : null
    return {
      changes: rows.map(r => ({
        at: iso(r.at), action: r.action, page_id: r.pageId, title: r.title, kind: r.kind,
        ...(r.state === 'live' ? { path: [...(chains.get(r.pageId) ?? []).map(a => a.title), r.title].join(' / ') } : { state: r.state }),
        by: r.user, via: botNameOf(r.source), ...(r.comment ? { comment: r.comment } : {}),
        ...(r.delta === null ? {} : { body_change: r.delta }), ...(r.revId ? { version_id: r.revId } : {}),
        ...(r.detail?.pages ? { pages: r.detail.pages } : {}),
        ...(r.action === 'move' ? r.detail?.workspace ? { moved: `${r.detail.workspace} (between workspaces)` } : { from: parent(r, r.detail?.from), to: parent(r, r.detail?.to) } : {}),
        ...(r.detail?.access ? { access: r.detail.access.map(a => a ?? 'inherit') } : {}),
        ...(r.detail?.public ? { public: r.detail.public.map(p => p ?? 'inherit') } : {}),
        ...(r.detail?.share ? { share_link: r.detail.share } : {}),
      })),
      next,
    }
  }))

  server.registerTool('page_history', {
    description: 'A page\'s versions. Without version_id: the list, newest first, with who saved each and when ("until" keeps those saved by a moment, so the first is how the page stood then). With version_id: what that version changed, as a unified diff of the body and the settings and properties before and after; compare "current" shows what has changed since that version instead, where "-" lines are what it had and the page no longer has. "full" adds the version\'s whole body and properties. A version may cover several saves made close together. "by" and "via" are as in recent_changes. To bring text back, write it with update_pages.',
    inputSchema: {
      page_id: z.string(),
      until: z.string().optional().describe('For the list: date and time with a time zone, like 2026-01-02T23:59:59+08:00'),
      limit: z.number().int().min(1).max(100).optional().describe('For the list; default 20'),
      offset: z.number().int().min(0).optional().describe('For the list'),
      version_id: z.string().optional(),
      compare: z.enum(['previous', 'current']).optional().describe('With version_id; default previous'),
      full: z.boolean().optional().describe('With version_id: also its whole body and properties'),
    },
    annotations: { readOnlyHint: true },
  }, ({ page_id, until, limit, offset, version_id, compare, full }: { page_id: string, until?: string, limit?: number, offset?: number, version_id?: string, compare?: 'previous' | 'current', full?: boolean }) => run(async () => {
    if (version_id === undefined ? compare !== undefined || full !== undefined : until !== undefined || limit !== undefined || offset !== undefined) {
      throw new ToolError('"until", "limit" and "offset" are for the list; "compare" and "full" go with "version_id".')
    }
    const at = until === undefined ? undefined : momentIn('until', until)
    await assertRead(ctx, page_id)
    const now = await loadPage(db, page_id)
    const currentId = now.page.latestRevId
    if (version_id === undefined) {
      const { rows, total } = await listVersions(db, page_id, { until: at, limit: limit ?? 20, offset: offset ?? 0 })
      return { page_id, title: now.page.title, total, offset: offset ?? 0, versions: rows.map(v => versionOut(v, currentId)) }
    }

    const version = (await versionsById(db, [version_id])).get(version_id)
    if (!version || version.pageId !== page_id) throw new NotFound('This page has no such version. page_history without version_id lists them.')
    const otherId = compare === 'current' ? currentId : version.parentRevId
    const reader = await pageReader(ctx, page_id)
    const [{ slots }, other, otherSlots, col] = await Promise.all([
      loadRevision(db, version_id),
      otherId ? versionsById(db, [otherId]).then(m => m.get(otherId)) : undefined,
      otherId ? loadRevision(db, otherId).then(r => r.slots) : {} as SlotsPayload,
      parentCollection(db, now.page),
    ])
    const [before, after] = compare === 'current' ? [slots, otherSlots] : [otherSlots, slots]
    const schema = col ? await getCollectionSchema(db, col.id) : null
    const titles = schema ? await relationTitles(db, reader, schema, [before.props ?? {}, after.props ?? {}]) : new Map<string, string>()
    const was = propsThen(schema, before.props ?? {}, titles, ctx.origin), is = propsThen(schema, after.props ?? {}, titles, ctx.origin)
    const changes = {
      body: lineDiff(before.main ?? '', after.main ?? '') ?? TOO_DIFFERENT,
      settings: changedKeys(was.settings, is.settings), properties: changedKeys(was.properties, is.properties),
      property_definitions: lineDiff(definitionsText(before), definitionsText(after)) ?? TOO_DIFFERENT,
      views: lineDiff(viewsText(before), viewsText(after)) ?? TOO_DIFFERENT,
    }
    const own = compare === 'current' ? was : is
    return {
      page_id, version: versionOut(version, currentId),
      // Null: the page's first version, shown against an empty page.
      compared_with: other ? versionOut(other, currentId) : null,
      changes: Object.fromEntries(Object.entries(changes).filter(([, v]) => v)),
      ...(full ? { full: {
        ...own, markdown: slots.main ?? '',
        ...(slots.schema ? { property_definitions: slots.schema.properties.map(defOut) } : {}),
        ...(slots.views ? { views: slots.views.map(v => viewOut(slots.schema ?? { properties: [] }, v)) } : {}),
      } } : {}),
    }
  }))

  server.registerTool('preview_page', {
    description: 'See what a page looks like after you change it, public or not. Returns preview_url, which shows the saved page as its public site would, read with your own access, for 10 minutes. It runs sandboxed, signed in as nobody, so localStorage is unavailable: open it in your browser tool, and reload it after further edits. Also returns "problems": what visitors would not see, components awaiting approval (the preview runs their current source anyway), and CSS that is ignored because of a mistake; the browser console repeats them on every load, along with component errors. Anyone with the address can see the page until it expires, so do not post it anywhere.',
    inputSchema: { page_id: z.string() },
    annotations: { readOnlyHint: true },
  }, ({ page_id }) => run(async () => {
    await assertRead(ctx, page_id)
    const reader = await pageReader(ctx, page_id)
    const { page } = await loadPage(db, page_id)
    const { ticket, exp } = await signPreview(ctx.files.secret, page_id, ctx.actor)
    return { preview_url: `${ctx.origin}/preview/${ticket}`, expires_at: new Date(exp).toISOString(), public: page.isPublic, problems: await previewProblems(db, ctx.env, reader, page_id) }
  }))

  server.registerTool('create_pages', {
    description: `Create up to ${CREATE_MAX} pages under parent_id (null for the top level of a workspace), in the order given. Under a collection, they become members and may take properties by name. Each result has the page's id, url and the "base" for update_pages, or why that page was not created.${typeCheckOn(ctx.env) ? TYPE_ERRORS : ''}`,
    inputSchema: {
      parent_id: z.string().nullable(),
      pages: z.array(z.object({
        title: z.string(), markdown: z.string().optional(), properties: z.record(z.string(), z.any()).optional(),
        icon: z.string().optional().describe(ICON_HINT),
        cover: z.string().optional().describe('An image URL or upload:<id>'),
        description: z.string().optional().describe('One-line plain-text summary sites use as the meta description'),
        content_model: z.enum(['markdown', 'tsx', 'css', 'canvas', 'slides']).optional().describe('"slides" makes a slide deck written like Slidev (read_syntax topic "slides"). "tsx" makes a React component page, "css" a style page: markdown is then its source. "canvas" makes a whiteboard: markdown is then its items, one JSON object per line (or a whole .canvas document)'),
      })).min(1).max(CREATE_MAX),
      create_missing_options: z.boolean().optional().describe('Add select / multi-select options that do not exist yet instead of failing'),
      workspace: z.string().optional().describe('Workspace id or alias; for parent_id null; needed when your token reaches several (list_workspaces)'),
    },
  }, ({ parent_id, pages, create_missing_options, workspace }: { parent_id: string | null, pages: NewPageIn[], create_missing_options?: boolean, workspace?: string }) => run(async () => {
    if (parent_id) { noWorkspaceWithPage(workspace, 'parent_id'); await assertWrite(ctx, parent_id) }
    const reader = parent_id ? await pageReader(ctx, parent_id) : await spaceReader(ctx, workspace)
    if (!parent_id) assertTopLevel(reader)
    const edit = await schemaEdit(db, parent_id, !!create_missing_options)
    // Checked before anything is written: createPage inserts the page first, so a rejected icon would leave an empty one.
    const ready = await eachItem(pages, 1, p => ({ title: p.title }), async p => {
      await assertFilesKnown(db, edit?.schema, p.properties)
      const props = applyItemProps(edit, {}, p.properties, props => { setLook(props, p); assertMedia(props) })
      return {
        main: p.content_model === 'canvas' ? canvasIn(p.markdown ?? '') : p.markdown ?? '',
        props: { ...props, ...(p.content_model && p.content_model !== 'markdown' ? { [SYS.contentModel]: p.content_model } : {}) },
      }
    })
    if (edit?.changed) await saveSchema(ctx, parent_id!, edit, '新增选项')
    // Siblings sort by this key; made up front and rising, so the pages keep the order given.
    const nextKey = monotonicFactory()
    const keys = pages.map(() => nextKey())
    const out = await eachItem(pages, SAVES, p => ({ title: p.title }), async (p, i) => {
      const r = ready[i]
      if ('error' in r) throw r.error
      const id = await createPage(db, { userId: ctx.userId, parentId: parent_id, workspaceId: reader.workspaceId, kind: 'page', title: p.title, main: r.value.main as string, props: r.value.props as Props, sortKey: keys[i], source: ctx.source })
      // The base update_pages needs, so a new page can be edited without reading it back first.
      return { id, url: adminUrl(ctx, id), base: (await loadPage(db, id)).shas }
    })
    return batchOut(await withTypeErrors(ctx, out, (i, value) => pages[i].content_model === 'tsx' ? { id: value.id as string, reader } : null))
  }))

  server.registerTool('update_pages', {
    description: `Edit up to ${UPDATE_MAX} pages in one call, each on its own: one failing does not stop the others. Pass each page's "base" unchanged from read_page, or from query_collection when its body is not replaced. Change the body with "edits" (exact find-and-replace, preferred: applied to the body as it is now, so they succeed while others edit elsewhere in it) or "markdown" (replaces the whole body; fails if the body changed since "base"), not both. In a canvas, let each edit replace whole lines; "markdown" there is checked, and refused with the line number when an item is not valid. Properties merge by name (null clears one). "slugs" replaces the page addresses (unique within the workspace). Only given fields change. Results come in the order given, with the new "base"; a conflicting page gives its current values and a "base" to retry with.${typeCheckOn(ctx.env) ? TYPE_ERRORS : ''}`,
    inputSchema: {
      pages: z.array(z.object({
        page_id: z.string(),
        base: z.record(z.string(), z.string()),
        title: z.string().optional(),
        edits: z.array(z.object({
          old_text: z.string().min(1).describe('Exact text currently in the body; must occur exactly once unless replace_all'),
          new_text: z.string(),
          replace_all: z.boolean().optional(),
        })).optional().describe('Applied in order; all succeed or nothing changes'),
        markdown: z.string().optional(),
        properties: z.record(z.string(), z.any()).optional(),
        slugs: z.array(z.string()).optional().describe('Replaces all addresses: first is canonical, the rest are aliases that redirect to it'),
        access: z.enum(['inherit', ...ACCESS]).optional().describe('Member default access; "inherit" follows the parent. Needs full access'),
        public: z.union([z.boolean(), z.literal('inherit')]).optional().describe('Published to the web: readable by websites (CMS) and the public site; "inherit" follows the parent. Needs full access'),
        icon: z.string().nullable().optional().describe(`${ICON_HINT}; null removes it`),
        cover: z.string().nullable().optional().describe('An image URL or upload:<id>; null removes it'),
        description: z.string().nullable().optional().describe('One-line plain-text summary sites use as the meta description; null removes it'),
      })).min(1).max(UPDATE_MAX),
      create_missing_options: z.boolean().optional().describe('Add select / multi-select options that do not exist yet instead of failing'),
    },
  }, ({ pages, create_missing_options }: { pages: PageEditIn[], create_missing_options?: boolean }) => run(async () => {
    assertDistinct(pages.map(p => p.page_id))
    const id = (p: PageEditIn) => ({ id: p.page_id })
    // Each collection is read once, and gets the options its pages add in one revision.
    const collections = new Map<string, Promise<{ edit: SchemaEdit, refused?: unknown, failed?: unknown } | null>>()
    const collectionOf = (parentId: string) => {
      let c = collections.get(parentId)
      if (!c) collections.set(parentId, c = (async () => {
        const edit = await schemaEdit(db, parentId, !!create_missing_options)
        if (!edit) return null
        // The collection is a page of its own: a token scoped to one member, or a guest granted only it, may not reach it.
        const refused = create_missing_options ? await assertLevel(ctx, parentId, EDIT, 'Creating select options').then(() => undefined, e => e) : undefined
        return { edit, refused }
      })())
      return c
    }

    const ready = await eachItem(pages, SAVES, id, async item => {
      const { page_id, base, title, edits, markdown, properties, slugs, access, public: pub, icon, cover, description } = item
      if (edits && markdown !== undefined) throw new ToolError('Give either "edits" or "markdown", not both.')
      const changesAccess = access !== undefined || pub !== undefined
      await assertWrite(ctx, page_id)
      if (changesAccess) await assertLevel(ctx, page_id, FULL, 'Changing access')
      const p = await loadPage(db, page_id)
      const col = p.page.parentId ? await collectionOf(p.page.parentId) : null
      await assertFilesKnown(db, col?.edit.schema, properties)
      const slots: Record<string, unknown> = {}
      if (markdown !== undefined) slots.main = contentModelOf(p.slots.props) === 'canvas' ? canvasIn(markdown) : markdown
      if (title !== undefined || slugs !== undefined || icon !== undefined || cover !== undefined || description !== undefined || changesAccess || (properties && Object.keys(properties).length)) {
        const props = applyItemProps(col?.edit ?? null, p.slots.props ?? {}, properties, (_, added) => {
          if (added && col?.refused) throw col.refused
          // Would conflict when saved anyway; found here, it adds no options for nothing.
          if ((base.props ?? null) !== (p.shas.props ?? null)) throw new HttpError(409, 'Conflict', { conflict: true, roles: ['props'] })
        })
        const next: Props = { ...props, ...(title !== undefined ? { [SYS.title]: title } : {}), ...(slugs !== undefined ? { [SYS.slugs]: slugs } : {}) }
        setLook(next, { icon, cover, description })
        slots.props = changesAccess
          ? setOwnAccess(next, { access: access === undefined ? undefined : access === 'inherit' ? null : access, public: pub === undefined ? undefined : pub === 'inherit' ? null : pub })
          : next
      }
      if (!Object.keys(slots).length && !edits?.length) throw new ToolError('Nothing to change.')
      return { slots, parentId: p.page.parentId, component: p.page.contentModel === 'tsx' && (slots.main !== undefined || !!edits?.length) ? await readerIn(ctx, p.page.workspaceId) : null }
    }, (item, e) => conflictNow(item, e))

    for (const [collectionId, c] of collections) {
      const col = await c.catch(() => null)
      if (col?.edit.changed) await saveSchema(ctx, collectionId, col.edit, '新增选项').catch(e => { col.failed = e })
    }

    // Addresses must be free and access is inherited, so pages changing either are saved one after another.
    const ordered = pages.some(p => p.slugs !== undefined || p.access !== undefined || p.public !== undefined)
    const out = await eachItem(pages, ordered ? 1 : SAVES, id, async (item, i) => {
      const r = ready[i]
      if ('error' in r) throw r.error
      const { slots, parentId } = r.value as { slots: Record<string, unknown>, parentId: string | null }
      const col = parentId ? await collections.get(parentId) : null
      if (col?.failed) throw col.failed
      // The body is edited live in its room: edits apply to whatever it holds now, while others keep typing.
      const res = await savePage(db, item.page_id, {
        userId: ctx.userId, base: item.base, slots, source: ctx.source,
        bodyEdits: item.edits?.length ? item.edits : undefined, cursorName: ctx.source.replace(/^agent:/, ''),
      })
      return { base: res.shas }
    }, async (item, e) => {
      const i = pages.indexOf(item), r = ready[i]
      return 'error' in r ? r.more : conflictNow(item, e)
    }).then(out => out.map(o => 'error' in o && conflictOf(o.error)?.conflict
      ? { ...o, error: new HttpError(409, conflictOf(o.error)?.roles?.includes('main')
          ? 'Conflict: the body changed since you read it. Call read_page again, merge your edit into the new body, and retry with its base.'
          : 'Conflict: the page changed since you read it. "current" is what it holds now in the fields you gave: check it, then retry with this "base".') }
      : o))
    return batchOut(await withTypeErrors(ctx, out, i => {
      const r = ready[i], reader = 'value' in r ? r.value.component as Reader | null : null
      return reader && { id: pages[i].page_id, reader }
    }))
  }))

  server.registerTool('query_collection', {
    description: 'List the members of a collection with readable property values, filtered and sorted by the server. Filters (all must hold) and sorts name properties as read_page shows them, plus "title" and "images", the number of different pictures in the body (and "created", "updated" for sorts). Filter values: select and multi_select take an option name, relation a page id, date "YYYY-MM-DD" (its start), checkbox true/false; "gt" and "lt" compare numbers; "contains" matches text, and an option name inside a list. For "or" on one property give "is", "is_not" or "contains" a list of values: {"property": "Status", "op": "is", "value": ["Draft", "Review"]} matches either, and "is_not" matches neither; an empty list does nothing. Returns the collection\'s "id" and "workspace", and "total" (members matching); page through with limit and offset. Each row has its "images", its icon and cover when set, and a "base" for changing everything but its body with update_pages.',
    inputSchema: {
      collection_id: z.string().describe('Collection id, or one of its slugs together with "workspace"'),
      workspace: z.string().optional().describe('With a slug: its workspace (id or alias); needed when your token reaches several'),
      filters: viewTerms.filters.optional(),
      sorts: viewTerms.sorts.optional().describe('Default: the collection\'s manual order'),
      limit: z.number().int().positive().max(500).optional().describe('Default 100'),
      offset: z.number().int().min(0).optional(),
    },
    annotations: { readOnlyHint: true },
  }, ({ collection_id: idOrSlug, workspace, filters, sorts, limit, offset }) => run(async () => {
    const collection_id = await findPage(ctx, idOrSlug, workspace)
    const reader = await pageReader(ctx, collection_id)
    const schema = await getCollectionSchema(db, collection_id)
    if (!schema) throw new ToolError('Not a collection.')
    const visible = schema.properties
    const viewFilters = filtersIn(schema, (filters ?? []) as FilterIn[])
    const viewSorts = sortsIn(schema, (sorts ?? []) as SortIn[])
    const { rows, total, bases } = await queryRows(db, collection_id, schema, { reader, filters: viewFilters, sorts: viewSorts, limit: limit ?? 100, offset: offset ?? 0, withBases: true })
    const titles = await relationTitles(db, reader, schema, rows.map(r => r.props))
    return {
      id: collection_id, workspace: await workspaceOut(ctx, reader),
      properties: visible.map(d => ({ name: d.name, type: d.type, ...(d.options ? { options: d.options.map(o => o.name) } : {}) })), total,
      rows: rows.map(r => ({
        id: r.id, title: r.title, images: r.images,
        ...(r.props[SYS.icon] ? { icon: r.props[SYS.icon] } : {}), ...(r.props[SYS.cover] ? { cover: r.props[SYS.cover] } : {}),
        properties: readableProps(schema, r.props, titles, ctx.origin) as Record<string, unknown>,
        base: { ...(bases?.has(r.id) ? { props: bases.get(r.id) } : {}) },
      })),
      mentions: await mentionTitles(ctx, reader, rows.flatMap(r => textMentions(schema, r.props))),
    }
  }))

  server.registerTool('add_properties', {
    description: `Add properties to a collection, shown in every view; all are added or none. Types: ${PROP_TYPES.join(', ')}. Needs full access.`,
    inputSchema: { collection_id: z.string(), properties: z.array(z.object(propertyInput)).min(1).max(50) },
  }, ({ collection_id, properties }: { collection_id: string, properties: PropertyIn[] }) => run(async () => {
    await assertLevel(ctx, collection_id, FULL, 'Adding properties')
    const col = await loadCollection(db, collection_id)
    const schema = structuredClone(col.slots.schema ?? { properties: [] })
    const added: PropertyDef[] = []
    for (const input of properties) {
      if (schema.properties.some(p => p.name === input.name)) throw new ToolError(`Property "${input.name}" already exists or is listed twice.`)
      const def = await newPropertyDef(ctx, input)
      schema.properties.push(def)
      added.push(def)
    }
    // Show them in every view, as adding a property in the editor shows it in the current one.
    const views = (col.slots.views ?? []).map(v => ({ ...v, columns: [...v.columns, ...added.map(d => d.id)] }))
    await savePage(db, collection_id, { userId: ctx.userId, base: col.shas, slots: { schema, views }, source: ctx.source, comment: `新增属性${added.map(d => `「${d.name}」`).join('')}`, forceNew: true })
    return { added: added.map(defOut) }
  }))

  server.registerTool('create_collection', {
    description: 'Create a collection (a database whose child pages are its members) under parent_id (null for the top level of a workspace), with optional properties and a table view showing them. A collection cannot be a member of another. Needs a full token and edit access to the parent.',
    inputSchema: {
      parent_id: z.string().nullable(), title: z.string(),
      properties: z.array(z.object(propertyInput)).optional(),
      workspace: z.string().optional().describe('Workspace id or alias; for parent_id null; needed when your token reaches several (list_workspaces)'),
    },
  }, ({ parent_id, title, properties, workspace }) => run(async () => {
    if (parent_id) { noWorkspaceWithPage(workspace, 'parent_id'); await assertWrite(ctx, parent_id) }
    const reader = parent_id ? await pageReader(ctx, parent_id) : await spaceReader(ctx, workspace)
    if (!parent_id) assertTopLevel(reader)
    if (reader.cap < FULL) throw new Forbidden(`Creating collections needs a full token; yours has ${capOf(reader)} access to this workspace.`)
    if (parent_id && (await loadPage(db, parent_id)).page.kind === 'collection') throw new ToolError('A collection cannot be a member of another collection.')
    const list = (properties ?? []) as PropertyIn[]
    const dup = list.find((p, i) => list.findIndex(q => q.name === p.name) !== i)
    if (dup) throw new ToolError(`Property "${dup.name}" is listed twice.`)
    const defs: PropertyDef[] = []
    for (const p of list) defs.push(await newPropertyDef(ctx, p))
    const id = await createPage(db, { userId: ctx.userId, parentId: parent_id, workspaceId: reader.workspaceId, kind: 'collection', title, schema: { properties: defs }, source: ctx.source })
    const col = await loadPage(db, id)
    return { id, title, url: adminUrl(ctx, id), properties: defs.map(defOut), views: (col.slots.views ?? []).map(v => viewOut({ properties: defs }, v)) }
  }))

  server.registerTool('update_property', {
    description: 'Change a collection property, named by its current name; only given fields change. "type" converts members\' values as the editor does (text to numbers, dates or options, options to text, …; a value that cannot convert is cleared, and stays in the member\'s history). Values convert a batch per call, starting with the call that changes the type: while "remaining" is above 0, you must call again with the property\'s current name and the same type, nothing else; until then those members hold values of the old type. Another change of type waits until remaining is 0. "options" is the full list in order: an option left out is deleted (members that had it show no value), rename_from renames an existing one. Needs full access.',
    inputSchema: {
      collection_id: z.string(),
      property: z.string().describe('Its current name'),
      name: z.string().min(1).optional(),
      type: z.enum(PROP_TYPES).optional(),
      options: z.array(z.object({
        name: z.string().min(1),
        color: z.enum(OPTION_COLORS).optional().describe('Default: the existing option\'s, or the next in turn'),
        rename_from: z.string().optional().describe('The current name of the option this one renames'),
      })).optional().describe('select / multi_select: every option, in order. Not together with a change of type'),
      target_collection_id: z.string().optional().describe('relation: the collection it points to; required when changing the type to relation'),
      multiple: z.boolean().optional().describe('relation: allow several targets'),
      internal: z.boolean().optional().describe('Hidden from the CMS API'),
      position: z.number().int().min(0).optional().describe('Index in the collection\'s property order, 0 first'),
    },
  }, ({ collection_id, property, name, type, options, target_collection_id, multiple, internal, position }) => run(async () => {
    await assertLevel(ctx, collection_id, FULL, 'Changing properties')
    const col = await loadCollection(db, collection_id)
    const schema = col.slots.schema ?? { properties: [] }
    const def = propByName(schema, property)
    const retype = type !== undefined && type !== def.type
    const finalType: PropType = type ?? def.type
    if (name !== undefined && name !== def.name && schema.properties.some(p => p.name === name)) throw new ToolError(`Property "${name}" already exists.`)
    if (options && retype) throw new ToolError('Change the type first, then edit the options in another call.')
    if (options && finalType !== 'select' && finalType !== 'multi_select') throw new ToolError('"options" is for select and multi_select properties.')
    if ((target_collection_id !== undefined || multiple !== undefined) && finalType !== 'relation') throw new ToolError('target_collection_id and multiple are for relation properties.')
    if (retype && finalType === 'relation' && !target_collection_id) throw new ToolError('Changing the type to relation needs target_collection_id.')
    if (target_collection_id) await assertCollectionTarget(ctx, target_collection_id)

    // Name, internal and position hold across a change of type; options and relation settings belong to the type.
    const general = (d: PropertyDef): PropertyDef => {
      const next = { ...d, ...(name !== undefined ? { name } : {}) }
      if (internal === true) next.internal = true
      else if (internal === false) delete next.internal
      return next
    }
    const typed = (d: PropertyDef): PropertyDef => ({
      ...d,
      ...(options ? { options: mergeOptions(d.options ?? [], options) } : {}),
      ...(target_collection_id !== undefined ? { target: target_collection_id } : {}),
      ...(multiple !== undefined ? { multiple } : retype && finalType === 'relation' ? { multiple: true } : {}),
    })
    const comment = name !== undefined && name !== def.name ? `属性「${def.name}」改名为「${name}」` : `修改属性「${def.name}」`
    // Writes `patch` over the property as it is now in the collection, if that changes anything.
    const patch = async (fn: (d: PropertyDef) => PropertyDef, pos?: number) => {
      const cur = await loadCollection(db, collection_id)
      const props = cur.slots.schema?.properties ?? []
      if (!props.some(p => p.id === def.id)) throw new NotFound(`Property "${def.name}" was removed meanwhile.`)
      const next = moveTo(props.map(p => p.id === def.id ? fn(p) : p), def.id, pos)
      if (JSON.stringify(next) === JSON.stringify(props)) return false
      await savePage(db, collection_id, { userId: ctx.userId, base: { schema: cur.shas.schema }, slots: { schema: { properties: next } }, source: ctx.source, comment, forceNew: true })
      return true
    }

    const reader = await pageReader(ctx, collection_id)
    if (retype) {
      // Values still waiting for the previous change hold the type before it; converting them from this one would clear them.
      const pending = await pendingConversion(db, reader, collection_id, def.id)
      if (pending?.ids.length) throw new ToolError(`The change of "${def.name}" to ${def.type} has ${pending.ids.length} members left to convert. Finish it first: call update_property with type "${def.type}" until remaining is 0.`)
      // Converts the first batch in this same call: an agent may stop after one call, and until the conversion reaches
      // them, members hold values of the old type under the new definition.
      await patch(general, position)
      await convertProperty(db, reader, ctx.userId, collection_id, def.id, finalType, false)
      await patch(typed)
      const now = (await getCollectionSchema(db, collection_id))!.properties.find(p => p.id === def.id)!
      return { property: defOut(now), ...(await continueConversion(collection_id, def.id) ?? { converted: 0, remaining: 0 }) }
    }
    const changed = await patch(d => typed(general(d)), position)
    const conversion = type !== undefined ? await continueConversion(collection_id, def.id) : null
    if (!changed && !conversion) {
      if (type !== undefined) return { property: defOut(def), converted: 0, remaining: 0 }
      throw new ToolError('Nothing to change.')
    }
    const now = (await getCollectionSchema(db, collection_id))!.properties.find(p => p.id === def.id)!
    return { property: defOut(now), ...conversion }
  }))

  /** One batch of a type change still under way for the property, or null when none is. */
  async function continueConversion(collectionId: string, propId: string) {
    const reader = await pageReader(ctx, collectionId)
    const pending = await pendingConversion(db, reader, collectionId, propId)
    if (!pending) return null
    const batch = pending.ids.slice(0, CONVERT_BATCH)
    const { done } = batch.length ? await convertValues(db, reader, ctx.userId, collectionId, propId, pending.from, batch) : { done: 0 }
    return { converted: done, remaining: pending.ids.length - batch.length }
  }

  server.registerTool('remove_property', {
    description: 'Delete a collection property and drop it from every view\'s columns, filters, sorts and board columns. Members\' values are not rewritten; the collection\'s history keeps the definition. Needs full access.',
    inputSchema: { collection_id: z.string(), property: z.string() },
    annotations: { destructiveHint: true },
  }, ({ collection_id, property }) => run(async () => {
    await assertLevel(ctx, collection_id, FULL, 'Removing properties')
    const col = await loadCollection(db, collection_id)
    const schema = col.slots.schema ?? { properties: [] }
    const def = propByName(schema, property)
    const views = (col.slots.views ?? []).map(v => ({
      ...v, columns: v.columns.filter(c => c !== def.id), filters: v.filters.filter(f => f.property !== def.id), sorts: v.sorts.filter(s => s.property !== def.id),
      ...(v.cover === def.id ? { cover: undefined } : {}), ...(v.group === def.id ? { group: undefined } : {}),
    }))
    await savePage(db, collection_id, {
      userId: ctx.userId, base: { schema: col.shas.schema, views: col.shas.views }, source: ctx.source, comment: `删除属性「${def.name}」`, forceNew: true,
      slots: { schema: { properties: schema.properties.filter(p => p.id !== def.id) }, views },
    })
    return { removed: def.name }
  }))

  server.registerTool('update_view', {
    description: `Create or change a view of a collection; without "view", creates one. Given fields replace the view's own. Filters and sorts take the same terms as query_collection. "columns" lists the properties shown, in order (the title always comes first and is not listed); "created", "updated" and "images" (how many pictures the body has) can be shown too. "cover" (gallery): a files property, "${BODY_COVER}" for the first image in each member's body (else the cover of its first video), "${PAGE_COVER}" for each member's page cover (that image where it has none), or null. "group_by" (board): the select property whose options are the board's columns; default the first one. "position" moves the view: the first one is the default, shown to people opening the collection for the first time. Needs edit access.`,
    inputSchema: {
      collection_id: z.string(),
      view: z.string().optional().describe('Id or name of the view to change; omit to create one'),
      name: z.string().min(1).optional(),
      type: z.enum(VIEW_TYPES).optional(),
      filters: viewTerms.filters.optional().describe('All must hold'),
      sorts: viewTerms.sorts.optional(),
      columns: z.array(z.string()).optional(),
      cover: z.string().nullable().optional(),
      group_by: z.string().optional(),
      position: z.number().int().min(0).optional().describe('Index among the collection\'s views, 0 first; a new view goes last by default'),
    },
  }, ({ collection_id, view, name, type, filters, sorts, columns, cover, group_by, position }) => run(async () => {
    await assertLevel(ctx, collection_id, EDIT, 'Changing views')
    const col = await loadCollection(db, collection_id)
    const schema = col.slots.schema ?? { properties: [] }
    const views = col.slots.views ?? []
    const before = view ? viewByRef(views, view) : null
    const finalType: ViewDef['type'] = type ?? before?.type ?? 'table'
    const fresh = (base: string) => { let n = base; for (let i = 2; views.some(x => x.name === n); i++) n = `${base} ${i}`; return n }
    const v: ViewDef = before ? structuredClone(before) : { id: newViewId(), name: name ?? fresh(VIEW_NAME[finalType]), type: finalType, filters: [], sorts: [], columns: schema.properties.map(p => p.id) }
    if (name !== undefined && views.some(x => x.name === name && x.id !== v.id)) throw new ToolError(`A view named "${name}" already exists.`)
    if (name !== undefined) v.name = name
    v.type = finalType
    if (filters) v.filters = filtersIn(schema, filters as FilterIn[])
    if (sorts) v.sorts = sortsIn(schema, sorts as SortIn[])
    if (columns) {
      if (columns.includes('title') && !schema.properties.some(p => p.name === 'title')) throw new ToolError('The title is always shown first; leave it out of "columns".')
      // A property goes before a system field of the same name: columns read from a view and written back stay what they were.
      const system = (c: string) => schema.properties.some(p => p.name === c) ? undefined : SYSTEM_FIELDS.find(f => f.term === c)
      v.columns = [...new Set((columns as string[]).map(c => (system(c) ?? propByName(schema, c)).id))]
    }
    if (cover !== undefined) {
      if (finalType !== 'gallery') throw new ToolError('"cover" is for gallery views.')
      if (cover === null) delete v.cover
      else if (COVER_IN[cover]) v.cover = COVER_IN[cover]
      else {
        const d = propByName(schema, cover)
        if (d.type !== 'files') throw new ToolError(`"cover" takes a files property, "${BODY_COVER}" or "${PAGE_COVER}"; "${cover}" is ${d.type}.`)
        v.cover = d.id
      }
    } else if (finalType === 'gallery' && before?.type !== 'gallery' && !v.cover) {
      // A view becoming a gallery gets a cover, as one made in the editor; an existing gallery keeps having none.
      v.cover = schema.properties.find(p => p.type === 'files')?.id ?? COVER_FROM_BODY
    }
    if (group_by !== undefined) {
      if (finalType !== 'board') throw new ToolError('"group_by" is for board views.')
      const d = propByName(schema, group_by)
      if (d.type !== 'select') throw new ToolError(`"group_by" takes a select property; "${group_by}" is ${d.type}.`)
      v.group = d.id
    } else if (finalType === 'board' && before?.type !== 'board' && !v.group) {
      v.group = schema.properties.find(p => p.type === 'select')?.id
    }
    // The columns show the grouping value already.
    if (!before && !columns) v.columns = v.columns.filter(id => id !== v.group)
    const next = moveTo(before ? views.map(x => x.id === v.id ? v : x) : [...views, v], v.id, position)
    if (JSON.stringify(next) === JSON.stringify(views)) throw new ToolError('Nothing to change.')
    await savePage(db, collection_id, {
      userId: ctx.userId, base: { views: col.shas.views }, source: ctx.source, forceNew: true,
      slots: { views: next },
      comment: before ? `修改视图「${before.name}」` : `新增视图「${v.name}」`,
    })
    return { view: viewOut(schema, v) }
  }))

  server.registerTool('remove_view', {
    description: 'Delete a view of a collection; a collection keeps at least one. Needs edit access.',
    inputSchema: { collection_id: z.string(), view: z.string().describe('Id or name') },
    annotations: { destructiveHint: true },
  }, ({ collection_id, view }) => run(async () => {
    await assertLevel(ctx, collection_id, EDIT, 'Removing views')
    const col = await loadCollection(db, collection_id)
    const views = col.slots.views ?? []
    const v = viewByRef(views, view)
    if (views.length <= 1) throw new ToolError('A collection keeps at least one view.')
    await savePage(db, collection_id, { userId: ctx.userId, base: { views: col.shas.views }, source: ctx.source, slots: { views: views.filter(x => x.id !== v.id) }, comment: `删除视图「${v.name}」`, forceNew: true })
    return { removed: { id: v.id, name: v.name } }
  }))

  server.registerTool('move_pages', {
    description: `Move up to ${UPDATE_MAX} pages under another parent (null for the top level of a workspace: "workspace", default each page's own), at the end or right after a sibling, in the order given. Needs full access to the pages and edit access to the new parent.`,
    inputSchema: {
      page_ids: z.array(z.string()).min(1).max(UPDATE_MAX), parent_id: z.string().nullable(), after_id: z.string().optional().describe('Place right after this sibling; default is the end'),
      workspace: z.string().optional().describe('For parent_id null: the workspace (id or alias) to move to; default each page\'s own'),
    },
  }, ({ page_ids, parent_id, after_id, workspace }: { page_ids: string[], parent_id: string | null, after_id?: string, workspace?: string }) => run(async () => {
    assertDistinct(page_ids)
    if (after_id && page_ids.includes(after_id)) throw new ToolError('after_id is one of the pages to move.')
    if (parent_id) { noWorkspaceWithPage(workspace, 'parent_id'); await assertLevel(ctx, parent_id, EDIT, 'Moving pages under this parent') }
    const space = workspace ? await spaceReader(ctx, workspace) : null
    // Each page goes right after the one before it.
    let after = after_id
    return batchOut(await eachItem(page_ids, 1, id => ({ id }), async page_id => {
      await assertLevel(ctx, page_id, FULL, 'Moving pages')
      const target = parent_id ? null : space ?? await pageReader(ctx, page_id)
      if (target) assertTopLevel(target)
      let prevId: string | null = null, nextId: string | null = null
      if (after) {
        const sibs = await db.select({ id: t.page.id }).from(t.page)
          .where(and(parent_id ? eq(t.page.parentId, parent_id) : and(isNull(t.page.parentId), eq(t.page.workspaceId, target!.workspaceId)), isNull(t.page.deletedAt))).orderBy(asc(t.page.sortKey))
        const list = sibs.map(s => s.id).filter(id => id !== page_id)
        const at = list.indexOf(after)
        if (at < 0) throw new ToolError('after_id is not a child of parent_id.')
        prevId = after
        nextId = list[at + 1] ?? null
      }
      await movePage(db, page_id, { parentId: parent_id, workspaceId: target?.workspaceId, prevId, nextId }, ctx)
      if (after) after = page_id
      return { parent_id, path: await path(db, await pageReader(ctx, page_id), page_id) }
    }))
  }))

  server.registerTool('trash_pages', {
    description: `Move up to ${UPDATE_MAX} pages (and their children) to the trash, where the owner can restore them. A page never touched since it was created (no title, body, settings, children or references) is deleted for good instead: its result has "discarded": true and an empty "trashed".`,
    inputSchema: { page_ids: z.array(z.string()).min(1).max(UPDATE_MAX) },
    annotations: { destructiveHint: true },
  }, ({ page_ids }: { page_ids: string[] }) => run(async () => {
    assertDistinct(page_ids)
    const gone = new Set<string>()
    return batchOut(await eachItem(page_ids, 1, id => ({ id }), async page_id => {
      // Went with a page above it, earlier in this call.
      if (gone.has(page_id)) return { trashed: [page_id], discarded: false }
      await assertLevel(ctx, page_id, FULL, 'Moving pages to the trash')
      if (await discardIfBlank(db, page_id)) return { trashed: [], discarded: true }
      const trashed = await deletePage(db, page_id, ctx)
      for (const id of trashed) gone.add(id)
      return { trashed, discarded: false }
    }))
  }))

  // ---- import (scripts/notion/upload.ts): the admin's import, for a full token ----
  // Files go up first through create_uploads; then import_check once (with update), import_pages per batch of
  // pages (parents first), import_finish per batch of ids. A bundle comes from src/shared/notion (convert-html.ts).
  const importReader = async (workspace?: string) => { const r = await spaceReader(ctx, workspace); assertImport(r); return r }
  const ids = z.array(z.string()).max(IMPORT_BATCH)
  server.registerTool('import_check', {
    description: 'Before an import that keeps ids (update): which of these page ids exist in this workspace, the schemas of existing collections, and pages that block the import (in another workspace or the trash). Needs a full token not connected to a page.',
    inputSchema: { ids: z.array(z.string()), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
    annotations: { readOnlyHint: true },
  }, ({ ids, workspace }) => run(async () => importCheck(db, (await importReader(workspace)).workspaceId, ids)), true)
  server.registerTool('import_pages', {
    description: `Create (or with update, revise) up to ${IMPORT_BATCH} pages of an import bundle under parent_id (null: the top level). Parents come before their children. file_ids maps the bundle's file keys to uploaded file ids. Needs a full token not connected to a page.`,
    inputSchema: { parent_id: z.string().nullable(), pages: z.array(z.record(z.string(), z.unknown())).max(IMPORT_BATCH), file_ids: z.record(z.string(), z.string()), update: z.boolean().optional(), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
  }, ({ parent_id, pages, file_ids, update, workspace }) => run(async () => {
    const reader = await importReader(workspace)
    return importPages(db, reader, ctx.userId, reader.workspaceId, { parentId: parent_id, pages: pages as unknown as ImportPage[], fileIds: file_ids, update })
  }), true)
  server.registerTool('import_finish', {
    description: `After every page of an import exists: derive links, property values and search text for up to ${IMPORT_BATCH} imported page ids. Needs a full token not connected to a page.`,
    inputSchema: { ids, workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
  }, ({ ids, workspace }) => run(async () => importFinish(db, (await importReader(workspace)).workspaceId, ids)), true)

  // ---- workspaces ----
  server.registerTool('list_workspaces', {
    description: 'The workspaces this token reaches, with your role in each; access is the most your token may do there (public: read public pages only; view; edit; full); emoji_style is how emoji used as icons are drawn there. Pass an id or alias as "workspace" to operations that take no page.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(async () => {
    const list = await reachable(ctx)
    const readers = await Promise.all(list.map(w => readerIn(ctx, w.id)))
    return { workspaces: list.map((w, i) => ({ id: w.id, name: w.name, icon: w.icon, alias: w.alias, emoji_style: w.emojiStyle, role: w.role, access: capOf(readers[i]) })) }
  }))

  server.registerTool('update_workspace', {
    description: 'Change a workspace\'s name, icon or alias (its public site address /s/<alias>; null releases it). Needs a full token of the workspace owner, not connected to a page.',
    inputSchema: {
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several'),
      name: z.string().optional(),
      icon: z.string().nullable().optional().describe(`${ICON_HINT}; null removes it`),
      alias: z.string().nullable().optional().describe('3–32 lowercase letters, digits and hyphens, starting with a letter; null releases it'),
    },
  }, ({ workspace, name, icon, alias }) => run(async () => {
    const r = await spaceReader(ctx, workspace)
    if (r.scopePageId) throw new Forbidden('This token is connected to one page; changing the workspace needs a token for the whole workspace.')
    if (r.cap < FULL || r.role !== 'owner') throw new Forbidden(`Changing a workspace needs a full token of its owner; yours has ${capOf(r)} access to it.`)
    if (name === undefined && icon === undefined && alias === undefined) throw new ToolError('Nothing to change.')
    // Check the alias before writing anything, so a rejected one leaves the name and icon unchanged too.
    if (alias) await assertAliasFree(db, r.workspaceId, alias)
    const ws = await updateWorkspace(db, r.workspaceId, { name, icon })
    if (alias !== undefined) Object.assign(ws!, await (alias === null ? releaseAlias(db, r.workspaceId) : setAlias(db, r.workspaceId, alias)))
    return { id: ws!.id, name: ws!.name, icon: ws!.icon, alias: ws!.alias }
  }))

  return ops
}

function buildServer(ctx: Ctx) {
  const server = new McpServer({ name: 'myo-cms', version: '1.0.0' }, { instructions: instructions(ctx.origin), jsonSchemaValidator: new CfWorkerJsonSchemaValidator() })
  server.registerResource('syntax', 'myo://docs/syntax', { title: '正文语法', description: 'Markdown and directive syntax for page bodies', mimeType: 'text/markdown' },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: SYNTAX.markdown }] }))
  for (const t of SYNTAX_TOPICS) if (t !== 'markdown') server.registerResource(`syntax-${t}`, `myo://docs/syntax/${t}`, { title: { tsx: 'React 组件', css: '样式页', canvas: '白板', slides: '幻灯片' }[t], description: `How to write pages with content_model "${t}"`, mimeType: 'text/markdown' },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: SYNTAX[t] }] }))
  for (const o of buildOps(ctx)) if (!o.httpOnly) server.registerTool(o.name, o.config, o.cb)
  return server
}

// ---- /api/v1: the same operations as plain JSON over HTTP ----

export function v1Catalog(origin: string, env: Ctx['env']) {
  const ops = buildOps({ env } as Ctx)
  return {
    description: 'Myosotis operations. `POST /api/v1/<name>` with a JSON body of the parameters and `Authorization: Bearer <token>`. The same operations are available over MCP at `/mcp`.',
    instructions: instructions(origin),
    syntax: Object.fromEntries(SYNTAX_TOPICS.map(t => [t, `${origin}/api/docs/syntax/${t}`])),
    operations: ops.map(o => ({ name: o.name, description: o.config.description, readOnly: !!o.config.annotations?.readOnlyHint, parameters: z.toJSONSchema(z.object(o.config.inputSchema)) })),
  }
}

export function v1OpenApi(origin: string, env: Ctx['env']) {
  const cat = v1Catalog(origin, env)
  return {
    openapi: '3.1.0',
    info: { title: 'Myosotis', version: '1', description: cat.description },
    servers: [{ url: origin }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearer: [] }],
    paths: Object.fromEntries(cat.operations.map(o => [`/api/v1/${o.name}`, {
      post: {
        operationId: o.name, summary: o.description,
        requestBody: { required: true, content: { 'application/json': { schema: o.parameters } } },
        responses: { 200: { description: 'Result as JSON' }, 400: { description: 'Invalid input' }, 403: { description: 'Not allowed for this token' }, 404: { description: 'Not found' }, 409: { description: 'Edit conflict' }, 503: { description: 'Read-only for now (code "read_only"); nothing was changed' } },
      },
    }])),
  }
}

export async function handleV1(req: Request, ctx: Ctx, name: string) {
  const op = buildOps(ctx).find(o => o.name === name)
  if (!op) return Response.json({ error: `Unknown operation "${name}". GET /api/v1 lists them.` }, { status: 404 })
  let body: unknown
  try { body = await req.json() } catch { body = {} }
  const parsed = z.object(op.config.inputSchema).safeParse(body ?? {})
  if (!parsed.success) return Response.json({ error: 'Invalid parameters', issues: parsed.error.issues }, { status: 400 })
  const res = await op.cb(parsed.data)
  const text = res.content[0].text
  const headers = { 'content-type': 'application/json; charset=utf-8' }
  if (BATCH.has(res)) return new Response(text, { status: STATUS.get(res) ?? 400, headers })
  if (res.isError) return Response.json({ error: text, ...FROZEN.get(res) }, { status: STATUS.get(res) ?? 400 })
  return new Response(text, { headers })
}

export async function handleMcp(req: Request, ctx: Ctx) {
  const server = buildServer(ctx)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  return transport.handleRequest(req)
}
