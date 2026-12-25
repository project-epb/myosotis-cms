import { mentionedIds } from '@/shared/mentions'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker-provider.js'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { chunk, type DB } from './db'
import * as t from './db/schema'
import { HttpError, backlinks, createPage, deletePage, getCollectionSchema, loadPage, movePage, pageTitles, parentCollection, savePage } from './core/pages'
import { EDIT, FULL, VIEW, accessWhere, pageLevel, permitted, readerFor, tokenCovers, workspaceOf, type Actor, type Reader } from './core/access'
import { assertAliasFree, releaseAlias, resolveWorkspace, setAlias, updateWorkspace } from './core/workspaces'
import { IMPORT_BATCH, importCheck, importFinish, importPages, type ImportPage } from './core/import'
import { ulid } from 'ulid'
import { queryRows } from './core/collections'
import { CONVERT_BATCH, convertProperty, convertValues, pendingConversion } from './core/convert'
import { search } from './core/search'
import { ACCESS, listOf, COVER_FROM_BODY, COVER_FROM_PAGE, OPTION_COLORS, PROP_TYPE_LABEL, SYS, ownAccess, ownPublic, setOwnAccess, slugsOf, type CollectionSchema, type FilterOp, type MemberRole, type PropType, type PropertyDef, type Props, type PropValue, type SelectOption, type ViewDef, type ViewFilter, type ViewSort } from '@/shared/model'
import syntaxDoc from '../../docs/markdown-syntax.md?raw'
import { listFiles, shareFile } from './core/files'
import { extractRefs, parseMd, type Node } from '@/shared/markdown'
import { markdownParams, tsxParams } from '@/shared/params'
import { contentModelOf, type ContentModel } from '@/shared/model'
import { approvalOf } from './core/code'
import { publicPath } from './site'
import { previewProblems, signPreview } from './core/preview'
import type { CodeEnv } from './core/code'
import { fileBySha, importUrl, signUpload } from './core/ingest'

// MCP over stateless streamable HTTP: a fresh server per request, nothing kept between calls.
// Properties are exchanged by *name* with readable values; ids stay internal, so agents cannot
// mistype a random property id or silently invent select options.

const instructions = (origin: string) => `Myosotis (myo) is a self-hosted knowledge base and headless CMS, modelled on Notion (nested pages, databases) and MediaWiki (revision history, links by id, Bucket-style typed data). Writing happens in a markdown dialect.

Concepts
- Workspace: a set of top-level pages and everything under them, with its own files and settings. Slugs are unique within a workspace. Your token acts for you within its scope: all your workspaces, some of them, or one page and its subtree. list_workspaces shows the ones it reaches. Operations on a page find its workspace from the page; the few that take no page (search, files, top-level pages, imports) take "workspace" (id or alias), required when your token reaches more than one.
- Page: title, markdown body, optional icon, cover and one-line description, child pages. Every save is a revision; nothing is lost and the owner can roll back.
- Collection: a page whose children are its members (rows). It defines typed properties (text, number, checkbox, date, url, select, multi_select, files, relation) and views (table, gallery). Members carry property values; read and write them by property name. read_page on a collection shows its properties and views; create_collection, add_property, update_property, remove_property, update_view and remove_view change them.
- Relation: a property pointing at members of a collection. The reverse direction ("referenced by") is derived, never stored twice.
- Access (as in Notion): each page has a member default access (none, view, edit, full) and a public switch, both inherited from the parent unless set; people may also be granted access to a page. public pages are what websites read through the CMS API and the public site. view reads, edit changes bodies and property values, adds select options and edits views, full also changes access, moves, trashes and edits collection properties.
- Slugs: a page's addresses; the first is canonical, the rest are aliases that redirect to it.
- Addresses: a page opens in the admin at ${origin}/p/<page id> (the link to give a person who will edit it); a public page reads on its workspace's site at ${origin}/s/<workspace alias or id>/<slug or page id>. read_page returns both as url and public_url.
- Files: uploaded images and attachments of a workspace, referenced as file:<id> (an image in the body is ![](file:<id>)). Find them with search_files; add them with create_upload, then write the returned ref into a page. Keep existing references intact.

Body syntax: call read_syntax (or read the resource myo://docs/syntax) before writing. Essentials:
- Link pages by id: :page{#<id>} (shows the live title) or [text](page:<id>). Never link to a URL for a page.
- Directives: :span[text]{.c-red}, :::callout … :::, :::toggle[title] … :::, ::::columns / :::column, ::::tabs / :::tab[title], ::view{#<view id>}, ::bookmark{url=…}.
- React component pages (content_model "tsx"): the body is TSX source (export default a React component; declare its props as \`export interface Props\`). create_page takes content_model "tsx". Under review mode your edits run only after the owner approves them; read_page's code_review says whether the current source is approved. Follow the rules for components in read_syntax; above all, timers, listeners and subscriptions go in useEffect with a cleanup, never at the top level of the module.
- Style pages (content_model "css"): the body is plain CSS. ::include{#<id>} adds it to the body it is written in (or to every page embedding that template); its selectors reach only that body. Give content classes with :::div{.card} … ::: or :span[…]{.x}, and use the --myo-* variables (see read_syntax), which follow the light and dark theme.
- Embed a page (a template or React component) by id: ::include{#<id> param="value"}, or inline :include{…}. It is read with each reader's own access: a public page embedding a template shows visitors a warning instead unless the template is public too. Make templates used on public pages public.
- In a template, :param[name]{default="…"} is what the include passes and ::slot the content it wraps. :prop[name]{default="…"} is a property of the page being read itself, by property name: one infobox template serves every member of a collection. Components get the same from useViewingPage() of 'myo:context', and other pages from usePage(id).

Working rules
- Search before creating; the page may exist under another title.
- read_page before update_page and pass its "base" unchanged. A conflict means someone edited meanwhile: re-read, merge, retry.
- Prefer "edits" (exact find-and-replace) over rewriting the whole markdown; keep the author's wording unless asked to rewrite.
- Use existing select options; create new ones only when asked to (create_missing_options).
- After changing how a page looks (styles, components, layout), check it with preview_page if you have a browser tool.
- Your permissions follow your token's level and your own access; a "not found" may mean the page is not visible to you.`

function plainText(n: Node): string {
  return typeof n.value === 'string' ? n.value : (n.children ?? []).map(plainText).join('')
}

const LEAD_MAX = 500

/** A body's top-level headings (# to ###), the text before the first one, and its length: read_page's outline. */
function outlineOf(md: string) {
  const headings: { level: number, text: string }[] = []
  const lead: string[] = []
  let started = false
  for (const n of parseMd(md).children ?? []) {
    if (n.type === 'heading') {
      started = true
      if (Number(n.depth) <= 3) headings.push({ level: Number(n.depth), text: plainText(n).trim() })
    } else if (!started && n.type !== 'code') lead.push(plainText(n).trim())
  }
  const text = lead.filter(Boolean).join('\n')
  return { outline: headings, lead: text.length > LEAD_MAX ? text.slice(0, LEAD_MAX) + '…' : text, body_length: md.length }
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
export type Ctx = { db: DB, userId: string, source: string, origin: string, actor: TokenActor, env: CodeEnv, files: { bucket: R2Bucket, secret: string } }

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
async function run(fn: () => Promise<unknown>) {
  try { return ok(await fn()) } catch (e) {
    if (e instanceof HttpError && e.status === 409 && (e.body as { conflict?: boolean } | undefined)?.conflict) {
      return fail(new Error('Conflict: the page changed since you read it. Call read_page again, merge your edit into the new content, and retry with the new base.'), 409)
    }
    return fail(e, e instanceof ToolError ? e.status : e instanceof HttpError ? e.status : 500)
  }
}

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
type Reachable = { id: string, name: string, icon: string | null, alias: string | null, role: MemberRole }
/**
 * The workspaces the token reaches: those in its scope that its creator still belongs to, once per request.
 * Outside them nothing is readable, not even public pages (those are for the CMS and the public site); otherwise
 * a token connected to one page would escape its subtree through another workspace.
 */
function reachable(ctx: Ctx) {
  let p = reachCache.get(ctx)
  if (!p) reachCache.set(ctx, p = (async () => {
    // Not as the admin lists them: no workspace is created for a fresh account here.
    const mine = await ctx.db.select({ id: t.workspace.id, name: t.workspace.name, icon: t.workspace.icon, alias: t.workspace.alias, role: t.workspaceMember.role })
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
const assertWrite = (ctx: Ctx, pageId: string) => assertLevel(ctx, pageId, EDIT, 'Changing this page')
/** New top-level pages: owners and members of the workspace, through a token that is not tied to one page. */
function assertTopLevel(r: Reader) {
  if (r.scopePageId) throw new Forbidden('This token is connected to one page and cannot reach the top level.')
  if (r.publicOnly || r.cap < EDIT || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden('Creating top-level pages needs an edit token of a workspace owner or member.')
}
// Files belong to the workspace; reading them is for its owners and members, adding them needs edit.
function assertFiles(r: Reader, write: boolean) {
  if (r.publicOnly || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden('Files are for owners and members of the workspace.')
  if (write && r.cap < EDIT) throw new Forbidden('Adding files needs an edit or full token.')
}

/** Imports write anywhere in the workspace: a full token of an owner or member, not tied to one page. */
function assertImport(r: Reader) {
  if (r.scopePageId) throw new Forbidden('This token is connected to one page; importing needs a token for the whole workspace.')
  if (r.publicOnly || r.cap < FULL || (r.role !== 'owner' && r.role !== 'member')) throw new Forbidden('Importing needs a full token of a workspace owner or member.')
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
    case 'files': return listOf(v).map(id => ({ id, url: `${origin}/files/${id}` }))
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
      return input as string[]
    }
  }
}

function applyProps(edit: SchemaEdit | null, current: Props, patch: Record<string, unknown> | undefined): Props {
  if (!patch || !Object.keys(patch).length) return current
  if (!edit) throw new ToolError('This page is not in a collection, so it has no properties.')
  const next = { ...current }
  for (const [name, value] of Object.entries(patch)) {
    const def = edit.schema.properties.find(p => p.name === name)
    if (!def) throw new ToolError(`No property "${name}". Properties: ${edit.schema.properties.map(p => p.name).join(', ')}. Use add_property to create one.`)
    const v = parseValue(def, value, edit)
    if (v === undefined) delete next[def.id]
    else next[def.id] = v
  }
  return next
}

/** Exact find-and-replace over the body; any miss or ambiguous match aborts the whole edit. */
async function schemaEdit(db: DB, collectionId: string | null | undefined, createOptions: boolean): Promise<SchemaEdit | null> {
  if (!collectionId) return null
  const col = await loadPage(db, collectionId)
  if (col.page.kind !== 'collection') return null
  return { schema: structuredClone(col.slots.schema ?? { properties: [] }), base: col.shas.schema, changed: false, createOptions }
}

/**
 * Persist schema additions on the collection as its own revision, before the member page is saved; against the
 * schema as it was read, so a concurrent change of structure is a conflict rather than overwritten.
 */
async function saveSchema(ctx: Ctx, collectionId: string, edit: SchemaEdit, comment: string) {
  await savePage(ctx.db, collectionId, { userId: ctx.userId, base: { schema: edit.base ?? '' }, slots: { schema: edit.schema }, source: ctx.source, comment })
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
const SYSTEM_TERMS: Record<string, string> = { title: SYS.title, created: 'sys.created', updated: 'sys.updated' }
const SYSTEM_NAMES: Record<string, string> = Object.fromEntries(Object.entries(SYSTEM_TERMS).map(([k, v]) => [v, k]))
/** Gallery covers not taken from a property: each member's first body image, or its page cover. */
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

const viewTerms = {
  filters: z.array(z.object({
    property: z.string(),
    op: z.enum(['is', 'is_not', 'contains', 'empty', 'not_empty', 'gt', 'lt']),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })),
  sorts: z.array(z.object({ property: z.string(), direction: z.enum(['asc', 'desc']).optional().describe('Default asc') })),
}
type FilterIn = { property: string, op: FilterOp, value?: string | number | boolean }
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

/** A filter or sort term: a property by name, or "title" (and "created", "updated" for sorts). */
function termOf(schema: CollectionSchema, name: string, sortable: boolean): { id: string, def?: PropertyDef } {
  const sys = SYSTEM_TERMS[name]
  if (sys && (sortable || sys === SYS.title)) return { id: sys }
  const def = schema.properties.find(d => d.name === name)
  if (!def) throw new ToolError(`Unknown property "${name}". Properties: ${['title', ...schema.properties.map(d => d.name)].join(', ')}.`)
  return { id: def.id, def }
}

function filtersIn(schema: CollectionSchema, filters: FilterIn[]): ViewFilter[] {
  return filters.map(f => {
    const { id, def } = termOf(schema, f.property, false)
    if ((f.op === 'gt' || f.op === 'lt') && def?.type !== 'number') throw new ToolError(`"${f.op}" compares numbers; "${f.property}" is ${def?.type ?? 'the title'}.`)
    let value: unknown = f.value
    // Stored lists hold option ids; the API speaks option names.
    if (def?.options && (f.op === 'is' || f.op === 'is_not') && value !== undefined && value !== '') {
      const opt = def.options.find(o => o.name === String(value))
      if (!opt) throw new ToolError(`"${f.property}" has no option "${value}". Options: ${def.options.map(o => o.name).join(', ')}.`)
      value = opt.id
    }
    return { property: id, op: f.op, ...(value !== undefined ? { value } : {}) }
  })
}

const sortsIn = (schema: CollectionSchema, sorts: SortIn[]): ViewSort[] =>
  sorts.map(s => ({ property: termOf(schema, s.property, true).id, direction: s.direction ?? 'asc' }))

/** A view as the API speaks it: properties and options by name. */
function viewOut(schema: CollectionSchema, v: ViewDef) {
  const defs = new Map(schema.properties.map(p => [p.id, p]))
  const term = (id: string) => SYSTEM_NAMES[id] ?? defs.get(id)?.name ?? null
  return {
    id: v.id, name: v.name, type: v.type,
    filters: v.filters.map(f => {
      const opt = (f.op === 'is' || f.op === 'is_not') ? defs.get(f.property)?.options?.find(o => o.id === f.value) : undefined
      return { property: term(f.property), op: f.op, ...(f.value !== undefined ? { value: opt ? opt.name : f.value } : {}) }
    }),
    sorts: v.sorts.map(s => ({ property: term(s.property), direction: s.direction })),
    columns: v.columns.flatMap(id => defs.has(id) ? [defs.get(id)!.name] : []),
    ...(v.type === 'gallery' ? { cover: v.cover ? COVER_OUT[v.cover] ?? defs.get(v.cover)?.name ?? null : null } : {}),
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

// ---- server ----

type OpResult = { content: { type: 'text', text: string }[], isError?: boolean }
/** `httpOnly`: offered at /api/v1 but not as an MCP tool (bulk operations for scripts, no use to an agent). */
export interface Op { name: string, config: { description: string, inputSchema: Record<string, z.ZodType>, annotations?: Record<string, boolean> }, cb: (args: any) => Promise<OpResult>, httpOnly?: boolean }

/** Every operation, shared by the MCP server and the /api/v1 HTTP transport. */
function buildOps(ctx: Ctx): Op[] {
  const { db } = ctx
  const ops: Op[] = []
  const server = { registerTool: (name: string, config: Op['config'], cb: Op['cb'], httpOnly?: boolean) => { ops.push({ name, config, cb, httpOnly }) } }

  server.registerTool('search', {
    description: 'Full-text search over page titles, bodies and text properties. Returns the total number of matches you can see, and a page of hits with ids, titles, paths, body_length, last update and a snippet (the opening of the page when its title holds every term, else the matching text; text properties count as part of the page). "under" limits it to the pages below one page. Page with limit/offset.',
    inputSchema: { query: z.string().min(1), under: z.string().optional().describe('Only search the pages below this page (its descendants)'), limit: z.number().int().min(1).max(50).optional(), offset: z.number().int().min(0).optional(), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
    annotations: { readOnlyHint: true },
  }, ({ query, under, limit, offset, workspace }) => run(async () => {
    if (under) { noWorkspaceWithPage(workspace, 'under'); await assertRead(ctx, under) }
    const reader = under ? await pageReader(ctx, under) : await spaceReader(ctx, workspace)
    const r = await search(db, reader, query, { limit: limit ?? 20, offset: offset ?? 0, under })
    return { total: r.total, offset: offset ?? 0, hits: await Promise.all(r.hits.map(async h => ({ id: h.id, title: h.title, kind: h.kind, path: await path(db, reader, h.id), snippet: h.snippet, body_length: h.bodyLength, updated_at: new Date(h.updatedAt).toISOString() }))) }
  }))

  server.registerTool('read_syntax', {
    description: 'The markdown dialect for page bodies (links, directives, callouts, columns, views, media), and how to write React component and style pages. Read it before writing a body.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(async () => syntaxDoc))

  const fileOut = (f: { id: string, name: string, mime: string, size: number, width?: number | null, height?: number | null }) =>
    ({ id: f.id, ref: `file:${f.id}`, name: f.name, mime: f.mime, size: f.size, width: f.width ?? null, height: f.height ?? null, url: `${ctx.origin}/files/${f.id}` })

  server.registerTool('search_files', {
    description: 'Find uploaded files by name. Returns each file\'s ref (file:<id>) to write into a page, plus type, size and image dimensions.',
    inputSchema: { query: z.string().optional(), kind: z.enum(['image', 'other']).optional(), limit: z.number().int().min(1).max(50).optional(), workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)') },
    annotations: { readOnlyHint: true },
  }, ({ query, kind, limit, workspace }) => run(async () => {
    const reader = await spaceReader(ctx, workspace)
    assertFiles(reader, false)
    const r = await listFiles(db, reader.workspaceId, { q: query, kind, limit: limit ?? 20 })
    return { matched: r.matched, files: r.files.map(fileOut) }
  }))

  server.registerTool('create_upload', {
    description: [
      'Add a file. Give either "url" or "name"+"mime"+"size"+"sha256".',
      'url: an http(s) URL the server downloads, or a data: URL (only for small files; every character costs you output). Returns the file.',
      'name/mime/size/sha256 (hex SHA-256 of the exact bytes): if that content is already stored, returns the existing file; otherwise returns a link valid for 10 minutes. Upload with `curl -T <path> "<upload_url>"`; the response is the file.',
      'Identical content is stored once. Limit 50 MB. Write the returned ref into a page with update_page, e.g. ![](file:<id>).',
    ].join('\n'),
    inputSchema: {
      url: z.string().optional(),
      name: z.string().min(1).max(200).optional(), mime: z.string().optional(),
      size: z.number().int().min(1).max(50 * 1024 * 1024).optional(), sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several (list_workspaces)'),
    },
  }, ({ url, name, mime, size, sha256, workspace }) => run(async () => {
    const reader = await spaceReader(ctx, workspace)
    assertFiles(reader, true)
    const ws = reader.workspaceId
    if (url) return { file: fileOut(await importUrl(db, ctx.files.bucket, ws, url)) }
    if (!name || !size || !sha256) throw new ToolError('Give either url, or name, mime, size and sha256.')
    const existing = await fileBySha(db, sha256)
    if (existing) { await shareFile(db, existing.id, ws); return { existing: true, file: fileOut(existing) } }
    const { ticket, exp } = await signUpload(ctx.files.secret, { name: name.replace(/[\\/]/g, '_'), mime: mime || 'application/octet-stream', size, sha256, workspaceId: ws })
    const upload_url = `${ctx.origin}/api/uploads/${ticket}`
    return { upload_url, method: 'PUT', expires_at: new Date(exp).toISOString(), curl: `curl -T <path> "${upload_url}"` }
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
      accessWhere(reader, VIEW),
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
    description: 'Read a page: title, path, its admin url (and public_url when published), who changed it last and when, properties by name, markdown body (TSX source when content_model is "tsx"), and the "base" to pass to update_page. With outline: true, the body is left out for its headings (# to ###), its lead (the text before the first heading) and its body_length: read that first when a page may be long. For a collection, also its property definitions and views; for any other page, "embed": how to embed it, the params it takes (from its :param directives or its TSX Props interface) and whether it takes content.',
    inputSchema: { page_id: z.string(), outline: z.boolean().optional().describe('Headings, lead and body_length instead of the whole body') },
    annotations: { readOnlyHint: true },
  }, ({ page_id, outline }) => run(async () => {
    await assertRead(ctx, page_id)
    const reader = await pageReader(ctx, page_id)
    const p = await loadPage(db, page_id)
    const col = await parentCollection(db, p.page)
    const schema = col ? await getCollectionSchema(db, col.id) : null
    const body = p.slots.main ?? ''
    const model = contentModelOf(p.slots.props)
    const [last] = p.page.latestRevId ? await db.select({ at: t.revision.updatedAt, by: t.user.name }).from(t.revision)
      .leftJoin(t.user, eq(t.user.id, t.revision.userId)).where(eq(t.revision.id, p.page.latestRevId)) : []
    return {
      id: page_id, kind: p.page.kind, title: p.page.title, path: await path(db, reader, page_id),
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
      ...(p.page.kind === 'collection' ? {} : { embed: embedOut(page_id, model, body) }),
      ...(model === 'tsx' ? { code_review: { approved: (await approvalOf(db, page_id))?.contentSha1 === p.shas.main } } : {}),
      ...(outline
        ? (model !== 'markdown' ? { body_length: body.length } : outlineOf(body))
        : { markdown: body, mentions: await mentionTitles(ctx, reader, [...extractRefs(body).pages, ...textMentions(schema, p.slots.props ?? {})]) }),
      ...await inbound(ctx, reader, page_id),
      base: p.shas,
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

  server.registerTool('create_page', {
    description: 'Create a page under parent_id (null for the top level of a workspace). Under a collection, the page becomes a member and may take properties by name. Returns its id, url and the "base" for update_page.',
    inputSchema: {
      parent_id: z.string().nullable(), title: z.string(), markdown: z.string().optional(), properties: z.record(z.string(), z.any()).optional(),
      content_model: z.enum(['markdown', 'tsx', 'css']).optional().describe('"tsx" makes a React component page, "css" a style page: markdown is then its source'),
      create_missing_options: z.boolean().optional().describe('Add select / multi-select options that do not exist yet instead of failing'),
      workspace: z.string().optional().describe('Workspace id or alias; for parent_id null; needed when your token reaches several (list_workspaces)'),
    },
  }, ({ parent_id, title, markdown, properties, content_model, create_missing_options, workspace }) => run(async () => {
    if (parent_id) { noWorkspaceWithPage(workspace, 'parent_id'); await assertWrite(ctx, parent_id) }
    const reader = parent_id ? await pageReader(ctx, parent_id) : await spaceReader(ctx, workspace)
    if (!parent_id) assertTopLevel(reader)
    let edit: SchemaEdit | null = null
    if (parent_id) {
      const parent = await loadPage(db, parent_id)
      if (parent.page.kind === 'collection') edit = await schemaEdit(db, parent_id, !!create_missing_options)
    }
    const props = { ...applyProps(edit, {}, properties), ...(content_model && content_model !== 'markdown' ? { [SYS.contentModel]: content_model } : {}) }
    if (edit?.changed) await saveSchema(ctx, parent_id!, edit, '新增选项')
    const id = await createPage(db, { userId: ctx.userId, parentId: parent_id, workspaceId: reader.workspaceId, kind: 'page', title, main: markdown ?? '', props, source: ctx.source })
    // The base update_page needs, so a new page can be edited without reading it back first.
    return { id, title, url: adminUrl(ctx, id), base: (await loadPage(db, id)).shas }
  }))

  server.registerTool('update_page', {
    description: 'Edit a page. Pass "base" from read_page unchanged. Change the body with "edits" (exact find-and-replace, preferred: applied to the body as it is now, so they succeed while others edit elsewhere in it) or "markdown" (replaces the whole body; fails if the body changed since "base"), not both. Properties merge by name (null clears one). "slugs" replaces the page addresses (unique within the workspace). Only given fields change.',
    inputSchema: {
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
      icon: z.string().nullable().optional().describe('An emoji, an image URL, or file:<id>; null removes it'),
      cover: z.string().nullable().optional().describe('An image URL or file:<id>; null removes it'),
      description: z.string().nullable().optional().describe('One-line plain-text summary sites use as the meta description; null removes it'),
      create_missing_options: z.boolean().optional().describe('Add select / multi-select options that do not exist yet instead of failing'),
    },
  }, ({ page_id, base, title, edits, markdown, properties, slugs, access, public: pub, icon, cover, description, create_missing_options }) => run(async () => {
    if (edits && markdown !== undefined) throw new ToolError('Give either "edits" or "markdown", not both.')
    await assertWrite(ctx, page_id)
    const changesAccess = access !== undefined || pub !== undefined
    if (changesAccess) await assertLevel(ctx, page_id, FULL, 'Changing access')
    const p = await loadPage(db, page_id)
    const col = await parentCollection(db, p.page)
    const edit = await schemaEdit(db, col?.id, !!create_missing_options)
    const slots: Record<string, unknown> = {}
    if (markdown !== undefined) slots.main = markdown
    const sys: Props = {
      ...(title !== undefined ? { [SYS.title]: title } : {}),
      ...(slugs !== undefined ? { [SYS.slugs]: slugs } : {}),
    }
    if (Object.keys(sys).length || icon !== undefined || cover !== undefined || description !== undefined || changesAccess || (properties && Object.keys(properties).length)) {
      let props: Props = { ...applyProps(edit, p.slots.props ?? {}, properties), ...sys }
      if (icon === null) delete props[SYS.icon]; else if (icon !== undefined) props[SYS.icon] = icon
      if (cover === null) delete props[SYS.cover]; else if (cover !== undefined) props[SYS.cover] = cover
      if (description === null || description === '') delete props[SYS.description]; else if (description !== undefined) props[SYS.description] = description
      if (changesAccess) props = setOwnAccess(props, { access: access === undefined ? undefined : access === 'inherit' ? null : access, public: pub === undefined ? undefined : pub === 'inherit' ? null : pub })
      slots.props = props
    }
    if (edit?.changed) {
      // The collection is a page of its own: a token scoped to this member, or a guest granted only it, may not reach it.
      await assertLevel(ctx, col!.id, EDIT, 'Creating select options')
      await saveSchema(ctx, col!.id, edit, '新增选项')
    }
    if (!Object.keys(slots).length && !edits?.length) throw new ToolError('Nothing to change.')
    // The body is edited live in its room: edits apply to whatever it holds now, while others keep typing.
    const res = await savePage(db, page_id, {
      userId: ctx.userId, base, slots, source: ctx.source,
      bodyEdits: edits?.length ? edits : undefined, cursorName: ctx.source.replace(/^agent:/, ''),
    })
    return { ok: true, base: res.shas }
  }))

  server.registerTool('query_collection', {
    description: 'List the members of a collection with readable property values, filtered and sorted by the server. Filters (all must hold) and sorts name properties as read_page shows them, plus "title" (and "created", "updated" for sorts). Filter values: select and multi_select take an option name, relation a page id, date "YYYY-MM-DD" (its start), checkbox true/false; "gt" and "lt" compare numbers; "contains" matches text, and an option name inside a list. Returns "total" (members matching); page through with limit and offset.',
    inputSchema: {
      collection_id: z.string(),
      filters: viewTerms.filters.optional(),
      sorts: viewTerms.sorts.optional().describe('Default: the collection\'s manual order'),
      limit: z.number().int().positive().max(500).optional().describe('Default 100'),
      offset: z.number().int().min(0).optional(),
    },
    annotations: { readOnlyHint: true },
  }, ({ collection_id, filters, sorts, limit, offset }) => run(async () => {
    await assertRead(ctx, collection_id)
    const reader = await pageReader(ctx, collection_id)
    const schema = await getCollectionSchema(db, collection_id)
    if (!schema) throw new ToolError('Not a collection.')
    const visible = schema.properties
    const viewFilters = filtersIn(schema, (filters ?? []) as FilterIn[])
    const viewSorts = sortsIn(schema, (sorts ?? []) as SortIn[])
    const { rows, total } = await queryRows(db, collection_id, schema, { reader, filters: viewFilters, sorts: viewSorts, limit: limit ?? 100, offset: offset ?? 0 })
    const titles = await relationTitles(db, reader, schema, rows.map(r => r.props))
    return {
      properties: visible.map(d => ({ name: d.name, type: d.type, ...(d.options ? { options: d.options.map(o => o.name) } : {}) })), total,
      rows: rows.map(r => ({ id: r.id, title: r.title, properties: readableProps(schema, r.props, titles, ctx.origin) as Record<string, unknown> })),
      mentions: await mentionTitles(ctx, reader, rows.flatMap(r => textMentions(schema, r.props))),
    }
  }))

  server.registerTool('add_property', {
    description: `Add a property to a collection, shown in every view. Types: ${PROP_TYPES.join(', ')}. Needs full access.`,
    inputSchema: { collection_id: z.string(), ...propertyInput },
  }, ({ collection_id, ...input }) => run(async () => {
    await assertLevel(ctx, collection_id, FULL, 'Adding properties')
    const col = await loadCollection(db, collection_id)
    const schema = structuredClone(col.slots.schema ?? { properties: [] })
    if (schema.properties.some(p => p.name === input.name)) throw new ToolError(`Property "${input.name}" already exists.`)
    const def = await newPropertyDef(ctx, input)
    schema.properties.push(def)
    // Show it in every view, as adding a property in the editor shows it in the current one.
    const views = (col.slots.views ?? []).map(v => ({ ...v, columns: [...v.columns, def.id] }))
    await savePage(db, collection_id, { userId: ctx.userId, base: col.shas, slots: { schema, views }, source: ctx.source, comment: `新增属性「${def.name}」`, forceNew: true })
    return { added: defOut(def) }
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
    if (reader.cap < FULL) throw new Forbidden('Creating collections needs a full token.')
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
    description: 'Delete a collection property and drop it from every view\'s columns, filters and sorts. Members\' values are not rewritten; the collection\'s history keeps the definition. Needs full access.',
    inputSchema: { collection_id: z.string(), property: z.string() },
    annotations: { destructiveHint: true },
  }, ({ collection_id, property }) => run(async () => {
    await assertLevel(ctx, collection_id, FULL, 'Removing properties')
    const col = await loadCollection(db, collection_id)
    const schema = col.slots.schema ?? { properties: [] }
    const def = propByName(schema, property)
    const views = (col.slots.views ?? []).map(v => ({
      ...v, columns: v.columns.filter(c => c !== def.id), filters: v.filters.filter(f => f.property !== def.id), sorts: v.sorts.filter(s => s.property !== def.id),
      ...(v.cover === def.id ? { cover: undefined } : {}),
    }))
    await savePage(db, collection_id, {
      userId: ctx.userId, base: { schema: col.shas.schema, views: col.shas.views }, source: ctx.source, comment: `删除属性「${def.name}」`, forceNew: true,
      slots: { schema: { properties: schema.properties.filter(p => p.id !== def.id) }, views },
    })
    return { removed: def.name }
  }))

  server.registerTool('update_view', {
    description: `Create or change a view of a collection; without "view", creates one. Given fields replace the view's own. Filters and sorts take the same terms as query_collection. "columns" lists the properties shown, in order (the title always comes first and is not listed). "cover" (gallery): a files property, "${BODY_COVER}" for the first image in each member's body, "${PAGE_COVER}" for each member's page cover, or null. Needs edit access.`,
    inputSchema: {
      collection_id: z.string(),
      view: z.string().optional().describe('Id or name of the view to change; omit to create one'),
      name: z.string().min(1).optional(),
      type: z.enum(['table', 'gallery']).optional(),
      filters: viewTerms.filters.optional().describe('All must hold'),
      sorts: viewTerms.sorts.optional(),
      columns: z.array(z.string()).optional(),
      cover: z.string().nullable().optional(),
    },
  }, ({ collection_id, view, name, type, filters, sorts, columns, cover }) => run(async () => {
    await assertLevel(ctx, collection_id, EDIT, 'Changing views')
    const col = await loadCollection(db, collection_id)
    const schema = col.slots.schema ?? { properties: [] }
    const views = col.slots.views ?? []
    const before = view ? viewByRef(views, view) : null
    const finalType = type ?? before?.type ?? 'table'
    const fresh = (base: string) => { let n = base; for (let i = 2; views.some(x => x.name === n); i++) n = `${base} ${i}`; return n }
    const v: ViewDef = before ? structuredClone(before) : { id: newViewId(), name: name ?? fresh(finalType === 'gallery' ? '画廊' : '表格'), type: finalType, filters: [], sorts: [], columns: schema.properties.map(p => p.id) }
    if (name !== undefined && views.some(x => x.name === name && x.id !== v.id)) throw new ToolError(`A view named "${name}" already exists.`)
    if (name !== undefined) v.name = name
    v.type = finalType
    if (filters) v.filters = filtersIn(schema, filters as FilterIn[])
    if (sorts) v.sorts = sortsIn(schema, sorts as SortIn[])
    if (columns) {
      if (columns.includes('title') && !schema.properties.some(p => p.name === 'title')) throw new ToolError('The title is always shown first; leave it out of "columns".')
      v.columns = [...new Set((columns as string[]).map(c => propByName(schema, c).id))]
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
    if (before && JSON.stringify(v) === JSON.stringify(before)) throw new ToolError('Nothing to change.')
    await savePage(db, collection_id, {
      userId: ctx.userId, base: { views: col.shas.views }, source: ctx.source, forceNew: true,
      slots: { views: before ? views.map(x => x.id === v.id ? v : x) : [...views, v] },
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

  server.registerTool('move_page', {
    description: 'Move a page under another parent (null for the top level of a workspace: "workspace", default the page\'s own), optionally right after a sibling. Needs full access to the page and edit access to the new parent.',
    inputSchema: {
      page_id: z.string(), parent_id: z.string().nullable(), after_id: z.string().optional().describe('Place right after this sibling; default is the end'),
      workspace: z.string().optional().describe('For parent_id null: the workspace (id or alias) to move to; default the page\'s own'),
    },
  }, ({ page_id, parent_id, after_id, workspace }) => run(async () => {
    await assertLevel(ctx, page_id, FULL, 'Moving pages')
    if (parent_id) { noWorkspaceWithPage(workspace, 'parent_id'); await assertLevel(ctx, parent_id, EDIT, 'Moving pages under this parent') }
    const target = parent_id ? null : workspace ? await spaceReader(ctx, workspace) : await pageReader(ctx, page_id)
    if (target) assertTopLevel(target)
    let prevId: string | null = null, nextId: string | null = null
    if (after_id) {
      const sibs = await db.select({ id: t.page.id }).from(t.page)
        .where(and(parent_id ? eq(t.page.parentId, parent_id) : and(isNull(t.page.parentId), eq(t.page.workspaceId, target!.workspaceId)), isNull(t.page.deletedAt))).orderBy(asc(t.page.sortKey))
      const list = sibs.map(s => s.id).filter(id => id !== page_id)
      const at = list.indexOf(after_id)
      if (at < 0) throw new ToolError('after_id is not a child of parent_id.')
      prevId = after_id
      nextId = list[at + 1] ?? null
    }
    await movePage(db, page_id, { parentId: parent_id, workspaceId: target?.workspaceId, prevId, nextId }, ctx)
    return { moved: page_id, parent_id, path: await path(db, await pageReader(ctx, page_id), page_id) }
  }))

  server.registerTool('trash_page', {
    description: 'Move a page (and its children) to the trash. The owner can restore it; there is no permanent delete.',
    inputSchema: { page_id: z.string() },
    annotations: { destructiveHint: true },
  }, ({ page_id }) => run(async () => {
    await assertLevel(ctx, page_id, FULL, 'Moving pages to the trash')
    return { trashed: await deletePage(db, page_id, ctx) }
  }))

  // ---- import (scripts/notion/upload.ts): the admin's import, for a full token ----
  // Files go up first through create_upload; then import_check once (with update), import_pages per batch of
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
    description: 'The workspaces this token reaches, with your role in each. Pass an id or alias as "workspace" to operations that take no page.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, () => run(async () => {
    return { workspaces: (await reachable(ctx)).map(w => ({ id: w.id, name: w.name, icon: w.icon, alias: w.alias, role: w.role })) }
  }))

  server.registerTool('update_workspace', {
    description: 'Change a workspace\'s name, icon or alias (its public site address /s/<alias>; null releases it). Needs a full token of the workspace owner, not connected to a page.',
    inputSchema: {
      workspace: z.string().optional().describe('Workspace id or alias; needed when your token reaches several'),
      name: z.string().optional(),
      icon: z.string().nullable().optional().describe('An emoji, an image URL, or file:<id>; null removes it'),
      alias: z.string().nullable().optional().describe('3–32 lowercase letters, digits and hyphens, starting with a letter; null releases it'),
    },
  }, ({ workspace, name, icon, alias }) => run(async () => {
    const r = await spaceReader(ctx, workspace)
    if (r.scopePageId) throw new Forbidden('This token is connected to one page; changing the workspace needs a token for the whole workspace.')
    if (r.cap < FULL || r.role !== 'owner') throw new Forbidden('Changing a workspace needs a full token of its owner.')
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
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: syntaxDoc }] }))
  for (const o of buildOps(ctx)) if (!o.httpOnly) server.registerTool(o.name, o.config, o.cb)
  return server
}

// ---- /api/v1: the same operations as plain JSON over HTTP ----

export function v1Catalog(origin: string) {
  const ops = buildOps({} as Ctx)
  return {
    description: 'Myosotis operations. `POST /api/v1/<name>` with a JSON body of the parameters and `Authorization: Bearer <token>`. The same operations are available over MCP at `/mcp`.',
    instructions: instructions(origin),
    syntax: `${origin}/api/docs/syntax`,
    operations: ops.map(o => ({ name: o.name, description: o.config.description, readOnly: !!o.config.annotations?.readOnlyHint, parameters: z.toJSONSchema(z.object(o.config.inputSchema)) })),
  }
}

export function v1OpenApi(origin: string) {
  const cat = v1Catalog(origin)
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
        responses: { 200: { description: 'Result as JSON' }, 400: { description: 'Invalid input' }, 403: { description: 'Not allowed for this token' }, 404: { description: 'Not found' }, 409: { description: 'Edit conflict' } },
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
  if (res.isError) return Response.json({ error: text }, { status: STATUS.get(res) ?? 400 })
  return new Response(text, { headers: { 'content-type': 'application/json; charset=utf-8' } })
}

export async function handleMcp(req: Request, ctx: Ctx) {
  const server = buildServer(ctx)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  return transport.handleRequest(req)
}
