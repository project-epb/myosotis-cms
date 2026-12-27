import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { CheckGroup } from '../../component-types/checker'
import { markdownDeclaration } from '../../component-types/markdown'
import type { PageAnswer } from '../../component-types/pages'
import { BUILD } from '@/shared/build'
import { renderHtml } from '@/shared/markdown'
import { MAX_PAGES, tsxImports } from '@/shared/model'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { VIEW, accessWhere, type Reader } from './access'
import { composedTree } from './compose'

// Types of the components an agent saves (spec: 2026-12-27-agent-type-check), checked in a Dynamic Worker: TypeScript
// with its libraries takes more than half the memory an instance may have. Never import anything here that imports
// `typescript-6`, except types.

/** Both optional: the binding is there only in builds made with AGENT_TYPE_CHECK=1 (vite.config.ts). */
export interface TypeCheckEnv { LOADER?: WorkerLoader, ASSETS?: Fetcher }
/** Errors by page, or why there was no check. */
export type TypeErrors = string[] | string

const WAIT_MS = 10_000, MAX_SOURCE = 300 * 1024
/** Where vite.config.ts puts the bundle of src/component-types/checker.ts. */
const CHECKER = '/myo-type-check/checker.js'

export const typeCheckOn = (env: TypeCheckEnv | undefined) => !!env?.LOADER

/** A reason not to check that the agent can make something of. */
class Skipped extends Error {}

const bytes = (text: string) => new TextEncoder().encode(text).length

/** Components `ids` of the reader's workspace as they are now, approved or not, with every page they lead to. `take` is told the size of each. */
async function collect(db: DB, reader: Reader, ids: string[], take: (size: number) => void): Promise<CheckGroup> {
  const components: CheckGroup['components'] = {}, pages: Record<string, PageAnswer> = {}
  const seen = new Set(ids)
  let next = ids
  while (next.length) {
    const found: string[] = []
    // The access condition binds a few parameters of its own.
    const rows = (await Promise.all(chunk(next, 1.2).map(c => db.select({ id: t.page.id, title: t.page.title, kind: t.page.kind, model: t.page.contentModel, body: t.content.body }).from(t.page)
      .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'main')))
      .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
      .where(and(inArray(t.page.id, c), isNull(t.page.deletedAt), accessWhere(reader, VIEW, 'page', true)))))).flat()
    const byId = new Map(rows.map(r => [r.id, r]))
    await Promise.all(next.map(async id => {
      const row = byId.get(id), body = row?.body ?? ''
      if (row?.kind === 'page' && row.model === 'tsx') {
        take(bytes(body))
        found.push(...tsxImports(body))
        if (ids.includes(id)) components[id] = body
        else pages[id] = { source: body, declaration: false }
      } else if (row?.kind === 'page' && row.model === 'markdown') {
        const source = markdownDeclaration(row.title, await paramsHtml(db, reader, id, body))
        take(bytes(source))
        pages[id] = { source, declaration: true }
      } else pages[id] = { problem: `Cannot import this page: ${!row ? 'it does not exist, or you may not view it' : row.kind === 'collection' ? 'it is a collection' : row.model === 'css' ? 'it is a style page; put ::include on the page that embeds the component instead' : 'it is a canvas'}.` }
    }))
    next = [...new Set(found)].filter(id => !seen.has(id)).slice(0, MAX_PAGES * ids.length - (seen.size - ids.length))
    next.forEach(id => seen.add(id))
  }
  return { components, pages }
}

/** A Markdown page's body as the component runtime gets it, as far as its params go. */
async function paramsHtml(db: DB, reader: Reader, id: string, body: string) {
  if (!body.includes('param')) return ''
  return renderHtml(await composedTree(db, reader, id, body, true, true), { page: () => null, file: () => '' })
}

/** Part of the checker's name: the loader remembers a load that failed, and would fail every later one of that name. */
let failedLoads = 0

async function load(assets: Fetcher, origin: string): Promise<WorkerLoaderWorkerCode> {
  const res = await assets.fetch(origin + CHECKER)
  // A missing asset answers with the admin app's page.
  if (!res.ok || !res.headers.get('content-type')?.includes('javascript')) throw new Error(`${CHECKER}: ${res.status} ${res.headers.get('content-type')}`)
  return { compatibilityDate: '2026-11-01', mainModule: 'checker.js', modules: { 'checker.js': await res.text() }, globalOutbound: null, env: {}, limits: { cpuMs: WAIT_MS } }
}

async function check(db: DB, env: TypeCheckEnv, origin: string, saved: { id: string, reader: Reader }[], signal: AbortSignal): Promise<Record<string, string[]>> {
  const spaces = new Map<string, { reader: Reader, ids: string[] }>()
  for (const { id, reader } of saved) {
    const known = spaces.get(reader.workspaceId)
    if (known) known.ids.push(id)
    else spaces.set(reader.workspaceId, { reader, ids: [id] })
  }
  let size = 0
  const groups = await Promise.all([...spaces.values()].map(s => collect(db, s.reader, s.ids, n => {
    if ((size += n) > MAX_SOURCE) throw new Skipped(`the source and everything it imports exceed ${MAX_SOURCE / 1024} KB`)
  })))
  const worker = env.LOADER!.get(`${BUILD}.${failedLoads}`, () => load(env.ASSETS!, origin).catch(e => { failedLoads++; throw e }))
  const res = await worker.getEntrypoint().fetch('https://checker/', { method: 'POST', body: JSON.stringify(groups), signal })
  if (!res.ok) throw new Error(`checker: ${res.status} ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

/** Checks components just saved, all together. Never throws: whatever goes wrong here, they are saved. */
export async function typeErrors(db: DB, env: TypeCheckEnv, origin: string, saved: { id: string, reader: Reader }[]): Promise<Record<string, TypeErrors>> {
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let found: Record<string, string[]> = {}, why = 'the type checker failed'
  try {
    found = await Promise.race([
      check(db, env, origin, saved, stop.signal),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Skipped(`it took longer than ${WAIT_MS / 1000} seconds`)), WAIT_MS) }),
    ])
  } catch (e) {
    if (e instanceof Skipped) why = e.message
    else console.error('[myo] type check:', e)
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
  return Object.fromEntries(saved.map(({ id }) => [id, found[id] ?? `Not type-checked: ${why}. The page is saved.`]))
}
