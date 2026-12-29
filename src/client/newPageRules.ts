import { ApiError } from './api'
import { SYS, type CollectionSchema, type Props, type SlotsPayload, type ViewDef } from '@/shared/model'

// Pages made in this browser that the server may not have yet (spec: 2026-12-29-write-before-created): what a record
// holds, in which order they are sent, and what an answer means. newPages.ts keeps and sends them.

export interface NewPage {
  id: string
  /** Whose it is; nobody else on this browser sees or sends it. */
  userId: string
  parentId: string | null
  workspaceId: string
  kind: 'page' | 'collection'
  model?: 'tsx' | 'css' | 'canvas' | 'slides'
  /**
   * What it is made with. Sent the same each time: the server cannot tell which attempt made the page, and answers with
   * the hashes of exactly this. What is written meanwhile is saved as any other change.
   */
  title: string, properties?: Props, views?: ViewDef[]
  /** The collection it is a member of, as it was. */
  collection?: { id: string, title: string, schema: CollectionSchema | null }
  at: number
  /**
   * `waiting`: sent until the server answers. `local`: refused, and waits for the person. `created`: the server has it;
   * what was written before may still have to be sent. `discarded`: thrown away, but the server may have made it.
   */
  state: 'waiting' | 'local' | 'created' | 'discarded'
  /** Waiting for an answer since then. */
  since: number
  /** Why it was refused, for the person. */
  reason?: string
  /** Its place was changed after it was first sent, so an answer may name the old one. */
  moved?: true
  /** The first version's hashes, once created. */
  shas?: Record<string, string>
}

/** The server does not have it, as far as this browser knows. */
export const isUnsent = (r: NewPage | undefined): r is NewPage & { state: 'waiting' | 'local' } => r?.state === 'waiting' || r?.state === 'local'

/** What the server stores as its first version. */
export function firstSlots(r: NewPage): SlotsPayload {
  const props: Props = { ...r.properties, ...(r.model ? { [SYS.contentModel]: r.model } : {}), [SYS.title]: r.title }
  return { main: '', props, ...(r.kind === 'collection' ? { schema: { properties: [] }, views: r.views ?? [] } : {}) }
}

/** `wait`: sent again later. `stop`: the others would fare no better now. */
export type Verdict = { kind: 'wait', stop: boolean, signIn?: boolean } | { kind: 'refused', reason: string }

export function judge(e: unknown, r: Pick<NewPage, 'parentId'>): Verdict {
  if (!(e instanceof ApiError)) return { kind: 'wait', stop: true }
  if (e.status === 401) return { kind: 'wait', stop: true, signIn: true }
  // Not our server's answer but something in between, a proxy or a Wi-Fi sign-in page.
  if (typeof e.body?.error !== 'string') return { kind: 'wait', stop: true }
  if (e.status === 429 || e.body.code === 'read_only') return { kind: 'wait', stop: true }
  if (e.status >= 500) return { kind: 'wait', stop: false }
  // The previous deployment says this of a page it made for us, too.
  if (e.status === 409 && e.body.code !== 'id_taken') return { kind: 'wait', stop: false }
  return { kind: 'refused', reason: reasonOf(e, r.parentId) }
}
function reasonOf(e: ApiError, parentId: string | null) {
  if (parentId && (e.status === 404 || e.message === '父页面不存在')) return '原来的上级页面已经被删除，或者你已经看不到它了。'
  if (parentId && e.status === 403) return '你没有在原来的上级页面下新建页面的权限。'
  if (e.status === 404 || e.status === 403) return '你已经不能在原来的工作区里新建页面了。'
  if (e.message === '集合里没有这个属性') return '所在的集合改过属性，和这个页面填的对不上了。'
  return `服务器没有接受它：${e.message}。`
}

/** Before the nth attempt after a failed one. */
export const retryDelay = (failures: number) => Math.min(60_000, 2_000 * 2 ** (failures - 1))

/** The next page to send: the oldest one whose parent the server has. */
export function nextToSend(all: Iterable<NewPage>, tried: ReadonlySet<string>): NewPage | undefined {
  const list = [...all], unsent = new Set(list.filter(isUnsent).map(r => r.id))
  return list.filter(r => (r.state === 'waiting' || r.state === 'discarded') && !tried.has(r.id) && !unsent.has(r.parentId ?? '')).sort((a, b) => a.at - b.at)[0]
}

/** Unsent pages under this one, parents before their children. */
export function unsentBelow(all: Iterable<NewPage>, id: string): NewPage[] {
  const list = [...all].filter(isUnsent).sort((a, b) => a.at - b.at), out: NewPage[] = []
  const add = (parent: string) => { for (const r of list) if (r.parentId === parent && !out.includes(r)) { out.push(r); add(r.id) } }
  add(id)
  return out
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)
/** Properties with a value here that the collection it goes to does not define. */
export const lostProperties = (props: Props, to: CollectionSchema | null) =>
  Object.keys(props).filter(k => !k.startsWith('sys.') && !isEmpty(props[k]) && !to?.properties.some(p => p.id === k))

/** Sent again from another place. The server refuses values of properties the collection there does not have. */
export function placed(r: NewPage, to: { parentId: string | null, workspaceId: string, collection?: NewPage['collection'] }, now: number): NewPage {
  const known = Object.entries(r.properties ?? {}).filter(([k]) => to.collection?.schema?.properties.some(p => p.id === k))
  const { reason: _, properties: __, collection: ___, ...rest } = r
  return { ...rest, ...to, ...(known.length ? { properties: Object.fromEntries(known) } : {}), state: 'waiting', since: now, moved: true }
}
/** Whether a page the server says it already had has to go to the place chosen since. */
export const misplaced = (r: NewPage, at: { parentId: string | null, workspaceId: string }) =>
  !!r.moved && (at.parentId !== r.parentId || (r.parentId === null && at.workspaceId !== r.workspaceId))
