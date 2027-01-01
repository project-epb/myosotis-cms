import { and, eq, inArray, isNull } from 'drizzle-orm'
import { themePages } from './compose'
import { LAYOUTS, layoutOf, slidesTree, themeOf } from '@/shared/slide-render'
import { parseDeck, readersSource } from '@/shared/slides'
import { compileCss } from '@/shared/css'
import { includedIds } from '@/shared/include'
import { extractRefs } from '@/shared/markdown'
import { canvasRefs, canvasTarget, parseCanvas, type Canvas } from '@/shared/canvas'
import { MAX_PAGES, SYS, contentModelOf, tsxImports, type ContentModel } from '@/shared/model'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { permitted, readerFor, workspaceOf, type Actor, type Reader } from './access'
import { approvalOf, codePolicy, stylesOn, type CodeEnv } from './code'
import { findViewCollection } from './collections'
import { HttpError, loadPage } from './pages'
import { pageStylesQuery } from './styles'
import { signTicket, verifyTicket } from './ticket'
import { getWorkspace } from './workspaces'

// Short-lived preview addresses for agents (spec: 2026-12-24-preview-page).

export const PREVIEW_TTL_MS = 10 * 60 * 1000
const PURPOSE = 'myosotis preview ticket v1'
type TokenActor = Extract<Actor, { kind: 'token' }>
interface PreviewTicket { page: string, actor: Omit<TokenActor, 'kind' | 'name'>, exp: number }

export async function signPreview(secret: string, page: string, { userId, workspaceIds, cap, workspaceCaps, pageId }: TokenActor) {
  const payload: PreviewTicket = { page, actor: { userId, workspaceIds, cap, workspaceCaps, pageId }, exp: Date.now() + PREVIEW_TTL_MS }
  return { ticket: await signTicket(secret, PURPOSE, payload), exp: payload.exp }
}

/** The page a ticket is for and its reader, with today's access: the ticket only says who asked. */
export async function openPreview(db: DB, secret: string, ticket: string): Promise<{ pageId: string, reader: Reader }> {
  const p = await verifyTicket<PreviewTicket>(secret, PURPOSE, ticket)
  if (!p) throw new HttpError(403, '预览链接无效')
  if (Date.now() > p.exp) throw new HttpError(403, '预览链接已过期，请重新获取')
  const ws = await workspaceOf(db, p.page)
  if (!ws) throw new HttpError(404, '页面不存在')
  const reader = await readerFor(db, { kind: 'token', name: '', ...p.actor }, ws)
  if (!(await permitted(db, reader, [p.page])).has(p.page)) throw new HttpError(404, '页面不存在')
  return { pageId: p.page, reader }
}

export interface Part { id: string, title: string, model: ContentModel, isPublic: boolean, body: string, /** For a component: whether this source is approved, `old` when only an earlier one is. */ approved?: 'yes' | 'old' | 'no', /** For a component: brought from elsewhere and not let run yet. */ foreign?: boolean }
/** Room for a page that includes as many as it may, and for what their components import. */
const MAX_PARTS = 2 * MAX_PAGES

/** The page and everything it is made of that `reader` may read (or `can` allows): included pages, components and their imports. */
export async function partsOf(db: DB, reader: Reader, rootId: string, can = (ids: string[]) => permitted(db, reader, ids)): Promise<Part[]> {
  const parts: Part[] = []
  const seen = new Set([rootId])
  let next = [rootId]
  while (next.length && parts.length < MAX_PARTS) {
    const ok = await can(next)
    const found: string[] = []
    for (const id of next.filter(id => ok.has(id)).slice(0, MAX_PARTS - parts.length)) {
      const { page, slots, shas } = await loadPage(db, id)
      if (page.deletedAt || page.workspaceId !== reader.workspaceId) continue
      const model = contentModelOf(slots.props), body = slots.main ?? ''
      const approved = model === 'tsx' ? await approvalOf(db, id) : null
      parts.push({ id, title: page.title || '未命名', model, isPublic: page.isPublic, body, ...(model === 'tsx' ? { approved: approved?.contentSha1 === shas.main ? 'yes' : approved ? 'old' : 'no', foreign: slots.props?.[SYS.foreign] === true } : {}) })
      if (model === 'tsx') found.push(...tsxImports(body))
      // A canvas embedded in another page shows a warning only, so nothing it includes counts there.
      else if (model === 'slides' && id === rootId) {
        const deck = parseDeck(body), theme = themeOf(deck)
        // Slides left out of the show need nothing.
        found.push(...includedIds(readersSource(body)), ...(theme ? [theme] : []), ...(await themePages(db, reader, deck)).map(p => p.id))
      } else if (model === 'markdown' || (model === 'canvas' && id === rootId)) found.push(...includedIds(body))
    }
    next = [...new Set(found)].filter(id => !seen.has(id))
    next.forEach(id => seen.add(id))
  }
  return parts
}

/** Whether a preview of `rootId` may read `id` for the component runtime: a part of the page, or a collection some part names. */
export async function previewCovers(db: DB, reader: Reader, rootId: string, id: string, what: 'code' | 'query') {
  if (id === rootId) return true
  const parts = await partsOf(db, reader, rootId)
  return what === 'code' ? parts.some(p => p.id === id) : parts.some(p => p.body.includes(id))
}

/** On a canvas: lines that cannot be read, lines drawn to nothing, and cards that show visitors nothing. */
async function canvasProblems(db: DB, reader: Reader, canvas: Canvas): Promise<string[]> {
  const nodes = new Set(canvas.nodes.map(n => n.id))
  const cards = [...new Set(canvas.nodes.flatMap(n => { const to = n.type === 'file' ? canvasTarget(n.file) : null; return to?.kind === 'page' ? [to.id] : [] }))]
  const seen = await permitted(db, reader, cards)
  const known = new Map<string, { title: string, isPublic: boolean }>()
  for (const c of chunk([...seen], 1)) for (const p of await db.select({ id: t.page.id, title: t.page.title, isPublic: t.page.isPublic }).from(t.page).where(inArray(t.page.id, c))) known.set(p.id, p)
  return [
    ...canvas.problems.map(p => `Line ${p.line} of the body is not shown: ${p.reason}`),
    ...canvas.edges.flatMap(e => [e.fromNode, e.toNode].filter(id => !nodes.has(id)).map(id => `Edge "${e.id}" is not drawn: there is no node "${id}".`)),
    ...cards.flatMap(id => {
      const p = known.get(id)
      return !p ? [`The card of page ${id} shows nothing: the page was not found, or is not visible to you.`]
        : p.isPublic ? [] : [`The card of "${p.title || '未命名'}" (${id}) shows visitors nothing: that page is not public.`]
    }),
  ]
}

/** On slides: frontmatter that cannot be read, and layouts or a theme that are not there. */
async function slideProblems(db: DB, reader: Reader, body: string): Promise<string[]> {
  const deck = parseDeck(body), theme = themeOf(deck)
  const known = new Set([...LAYOUTS, ...(await themePages(db, reader, deck)).filter(p => p.model !== 'css').map(p => p.title.trim())])
  return [
    ...(deck.settings.theme && !(theme && (await permitted(db, reader, [theme])).has(theme)) ? [`The theme "${deck.settings.theme}" was not found, or is not visible to you: it must be the id of a page in this workspace. The built-in layouts are used.`] : []),
    ...deck.slides.flatMap((s, i) => [
      ...(s.problem ? [`Slide ${i + 1}: its frontmatter is not read: ${s.problem}`] : []),
      ...(known.has(layoutOf(s, i)) ? [] : [`Slide ${i + 1}: there is no layout "${layoutOf(s, i)}"; "default" is used.`]),
    ]),
  ]
}

/** What the preview does not show by itself: what visitors would miss, code awaiting review, style sheets dropped whole. In English, for agents. */
export async function previewProblems(db: DB, env: CodeEnv, reader: Reader, rootId: string): Promise<string[]> {
  const out: string[] = []
  const name = (p: { id: string, title: string }) => `"${p.title}" (${p.id})`
  const parts = await partsOf(db, reader, rootId)
  const policy = await codePolicy(db, env)
  for (const p of parts) {
    if (p.id !== rootId && !p.isPublic) out.push(`${name(p)} is part of this page but not public: visitors get a warning or nothing in its place. Make it public too.`)
    if (p.model !== 'tsx') continue
    if (policy.safe || policy.mode === 'off') out.push(`Component ${name(p)} does not run: this instance has components switched off.`)
    else if (p.foreign || (policy.mode === 'review' && p.approved !== 'yes')) out.push(`Component ${name(p)}: this preview runs its current source, but everyone else ${p.approved === 'old' ? 'still gets the last approved one' : 'gets an error'} until ${p.foreign ? 'someone who may let it run' : 'the instance owner'} approves it in the admin.`)
  }

  for (const p of parts) if (p.model === 'canvas' && p.id !== rootId) out.push(`${name(p)} is a canvas, which cannot be embedded: a warning is shown in its place.`)
  for (const p of parts) if (p.model === 'slides' && p.id !== rootId) out.push(`${name(p)} is a slides page, which cannot be embedded: a warning is shown in its place.`)
  const root = parts.find(p => p.id === rootId)
  if (root?.model === 'slides') out.push(...await slideProblems(db, reader, root.body))
  const canvas = root?.model === 'canvas' ? parseCanvas(root.body) : null
  if (canvas) out.push(...await canvasProblems(db, reader, canvas))

  const viewIds = [...new Set([...parts.filter(p => p.model === 'markdown' || p.model === 'slides').flatMap(p => extractRefs(p.model === 'slides' ? slidesTree(parseDeck(p.body)) : p.body).views), ...(canvas ? canvasRefs(canvas).views : [])])]
  for (const viewId of viewIds) {
    const colId = await findViewCollection(db, viewId)
    const [col] = colId ? await db.select({ id: t.page.id, title: t.page.title, isPublic: t.page.isPublic }).from(t.page).where(and(eq(t.page.id, colId), eq(t.page.workspaceId, reader.workspaceId), isNull(t.page.deletedAt))) : []
    if (!col || !(await permitted(db, reader, [col.id])).has(col.id)) out.push(`View ${viewId} was not found, or its collection is not visible to you: nothing is shown in its place.`)
    else if (!col.isPublic) out.push(`View ${viewId} is of ${name(col)}, a collection that is not public: visitors see nothing in its place.`)
  }

  if (!stylesOn(env)) {
    if (parts.some(p => p.model === 'css')) out.push('Style pages have no effect: this instance has them switched off.')
    return out
  }
  const sheets = new Map(parts.filter(p => p.model === 'css').map(p => [p.id, { title: p.title, css: p.body }]))
  const set = (await pageStylesQuery(db, rootId)).map(s => s.id)
  const global = (await getWorkspace(db, reader.workspaceId))?.cssPageId
  const more = [...new Set([...set, ...(global ? [global] : [])])].filter(id => !sheets.has(id))
  const titles = new Map(more.length ? (await db.select({ id: t.page.id, title: t.page.title }).from(t.page).where(inArray(t.page.id, more))).map(p => [p.id, p.title]) : [])
  for (const id of more) if (titles.has(id)) sheets.set(id, { title: titles.get(id) || '未命名', css: (await loadPage(db, id)).slots.main ?? '' })
  for (const [id, s] of sheets) {
    const r = compileCss(s.css, 'document')
    if ('error' in r) out.push(`Style page ${name({ id, title: s.title })} is ignored entirely, line ${r.line}: ${r.error}`)
  }
  return out
}
