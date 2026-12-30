import type { CollectionSchema, Face, Props, SlotRole, SlotsPayload, ViewDef } from '@/shared/model'
import { wsApi, type ListAnswer } from './store'
import { noticeResponse } from './build'
import { noteRefused } from './readOnly'
import { noteUpload } from './faces'
import { editUnsent } from './draft'
import { newPage } from './newPages'
import { isUnsent } from './newPageRules'
import { addPoster, posterOfFile, thumbsOf } from './previews'
import type { IncludeTarget } from '@/shared/include'

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: any) { super(message) }
}

const isReadOnly = (status: number, body: any) => status === 503 && body?.code === 'read_only'
/** Refused because the site is read-only for now; api() has already said so to the person. */
export const refusedReadOnly = (e: unknown) => e instanceof ApiError && isReadOnly(e.status, e.body)

/** Posts a form and tells how much of it has gone (0–1), which fetch cannot. */
const postCounted = (path: string, form: FormData, onSent: (part: number) => void) => new Promise<Response>((resolve, reject) => {
  const x = new XMLHttpRequest()
  x.open('POST', path)
  x.upload.onprogress = e => { if (e.lengthComputable) onSent(e.loaded / e.total) }
  x.onload = () => resolve(new Response(x.responseText, {
    status: x.status,
    headers: x.getAllResponseHeaders().trim().split('\r\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim()] as [string, string] }),
  }))
  x.onerror = x.onabort = () => reject(new Error('网络断了'))
  x.send(form)
})

/** `quiet`: asked by itself, not by the person, so a refusal neither sends them to sign in nor says an edit was lost. `timeout`: ms. `onSent`: with a form only. */
export async function api<T = any>(path: string, init: { method?: string, body?: unknown, form?: FormData, quiet?: boolean, timeout?: number, onSent?: (part: number) => void } = {}): Promise<T> {
  const res = init.form && init.onSent ? await postCounted(path, init.form, init.onSent) : await fetch(path, {
    method: init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET'),
    headers: init.form ? undefined : { 'content-type': 'application/json' },
    body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
    credentials: 'same-origin',
    signal: init.timeout ? AbortSignal.timeout(init.timeout) : undefined,
  })
  noticeResponse(res)
  const data: any = await res.json().catch(() => null)
  if (res.status === 401 && !init.quiet && !path.startsWith('/api/auth')) {
    // A visitor of a public page who wants to copy it comes back to that after signing in.
    if (location.pathname !== '/login') location.href = location.pathname.startsWith('/copy/') ? `/login?to=${encodeURIComponent(location.pathname)}` : '/login'
  }
  if (isReadOnly(res.status, data) && !init.quiet) noteRefused()
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`, data)
  return data as T
}

export type SlotShas = Partial<Record<SlotRole, string>>

export interface PageRow {
  id: string
  parentId: string | null
  workspaceId: string
  kind: 'page' | 'collection'
  title: string
  slug: string | null
  memberAccess: number
  isPublic: boolean
  sortKey: string
  latestRevId: string | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface PageData {
  page: PageRow
  revId: string | null
  shas: SlotShas
  slots: SlotsPayload
  /** The signed-in person's level on the page: 0 none … 3 full. */
  access: number
  /** Ancestors the reader may see, root first, up to the first hidden one. */
  ancestors: TreeNode[]
  collection: { id: string, title: string, schema: CollectionSchema | null } | null
  /** An untouched page (never a body, no children) the reader may turn into a collection. */
  convertible?: boolean
  /** On a public page the reader has full access to: whether the pages above let others copy it. */
  copyableAbove?: boolean
  /** Style pages set on this page (`from` is its id) and on its ancestors, farthest first. */
  styles: { id: string, from: string, updatedAt: number, css: string }[]
}

/** What showing an opened page needs besides the page (server/core/open.ts PageExtra). */
export interface PageExtra {
  lists: ListAnswer[], nodes: TreeNode[], missing: string[]
  includes: Record<string, IncludeTarget>
  files: Record<string, { width: number | null, height: number | null, mime: string, face: Face | null, poster: boolean | null }>
  cards: Record<string, PageCard>
  views: { id: string, status: number, data?: ViewData }[]
}

/** What a card or preview of a page shows besides its tree entry (server/core/page-text.ts). */
export interface PageCard { image: string | null, imagePosition: number | null, face?: Face, text: string, names?: string[] }

export interface TreeNode {
  id: string, parentId: string | null, workspaceId: string, kind: 'page' | 'collection', title: string, sortKey: string,
  /** Effective member default access (0–3) and published-to-the-web, both inherited. */
  memberAccess: number, isPublic: boolean,
  icon: string | null, bodyLen: number, updatedAt: number,
  /** `tsx`: a React component page. */
  contentModel: 'markdown' | 'tsx' | 'css' | 'canvas' | 'slides',
  /** The signed-in person's level (0–3); live messages leave it out, the tree keeps the last known one. */
  access?: number
  /** Live children, whoever may see them, up to CHILDREN_CAP; live messages leave it out, the tree keeps the last known one. */
  children: number
}

export interface ViewRow { id: string, title: string, slug: string | null, isPublic: boolean, createdAt: number, updatedAt: number, images: number, props: Props, sortKey?: string, coverFile?: string | null, image?: string | null, imagePosition?: number | null, faces?: Record<string, Face>, noPicture?: string[] }
export interface ViewData {
  collection: { id: string, title: string }
  schema: CollectionSchema
  views: ViewDef[]
  view: ViewDef | undefined
  rows: ViewRow[]
  /** Rows matching the view's filters, and members without them. */
  total: number, all: number
  titles: Record<string, { id: string, title: string }>
}

export interface SaveResult { revId: string, shas: SlotShas, merged: boolean }

export interface FileRow { id: string, name: string, mime: string, size: number, createdAt: number, orphanSince: number | null, width: number | null, height: number | null, face: Face | null, poster: boolean | null }

/** Upload a file with the smaller pictures of it that this browser can make. */
export async function uploadFile(file: File, onSent?: (part: number) => void): Promise<FileRow> {
  // Before the wait: the person may turn to another workspace meanwhile.
  const workspace = wsApi('')
  const form = new FormData()
  form.append('file', file)
  const thumbs = await thumbsOf(file)
  for (const { w, blob } of thumbs) form.append(`thumb${w}`, blob)
  const poster = file.type.startsWith('video/') ? await posterOfFile(file) : null
  if (poster) addPoster(form, poster)
  const row = api<FileRow>(`${workspace}/files`, { form, onSent })
  if (file.type.startsWith('image/')) noteUpload(thumbs.find(t => t.w === 320)?.blob ?? file, row, workspace)
  return row
}

/** How far a batch is: `at` is the file being sent, from 1; `part` is what has gone of all their bytes, 0–1. */
export interface UploadProgress { at: number, of: number, part: number }
export interface FailedUpload { name: string, error: string }

/** Upload one after another. A file that fails does not hold up the rest. The stored rows, not the given Files: an identical upload answers with the file already there. */
export async function uploadFiles(files: File[], onProgress: (p: UploadProgress) => void): Promise<{ stored: FileRow[], failed: FailedUpload[] }> {
  const stored: FileRow[] = [], failed: FailedUpload[] = [], total = files.reduce((n, f) => n + f.size, 0) || 1
  let gone = 0
  for (const [i, f] of files.entries()) {
    const tell = (part: number) => onProgress({ at: i + 1, of: files.length, part: (gone + f.size * part) / total })
    tell(0)
    try { stored.push(await uploadFile(f, tell)) } catch (e) {
      // Refused for all of them; api() has told the person or sent them to sign in.
      if (refusedReadOnly(e) || (e instanceof ApiError && e.status === 401)) break
      failed.push({ name: f.name, error: e instanceof Error ? e.message : String(e) })
    }
    gone += f.size
  }
  return { stored, failed }
}
export const failedText = (failed: FailedUpload[]) => failed.map(f => `${f.name}（${f.error}）`).join('、')

/** An empty property is absent, null, '' or [], depending on who cleared it. */
export function samePropValue(a: unknown, b: unknown) {
  const norm = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && !v.length) ? 'null' : JSON.stringify(v)
  return norm(a) === norm(b)
}

/**
 * Read-modify-write of one page's props, for table cells. When a property no longer holds what the edit started from
 * (`before`), nothing is written and the page's current props come back instead.
 */
export async function patchProps(pageId: string, patch: Props, before: Props): Promise<Props | null> {
  if (isUnsent(newPage(pageId))) { await editUnsent(pageId, slots => ({ props: { ...slots.props, ...patch } })); return null }
  const p = await api<PageData>(`/api/pages/${pageId}`), now = p.slots.props ?? {}
  if (Object.keys(before).some(k => !samePropValue(now[k], before[k]))) return now
  await api<SaveResult>(`/api/pages/${pageId}`, { method: 'PUT', body: { base: { props: p.shas.props }, slots: { props: { ...now, ...patch } } } })
  return null
}

export async function patchCollection(colId: string, fn: (slots: { schema: CollectionSchema, views: ViewDef[] }) => { schema?: CollectionSchema, views?: ViewDef[] }): Promise<unknown> {
  if (isUnsent(newPage(colId))) return editUnsent(colId, slots => fn({ schema: slots.schema ?? { properties: [] }, views: slots.views ?? [] }))
  const p = await api<PageData>(`/api/pages/${colId}`)
  const next = fn({ schema: p.slots.schema ?? { properties: [] }, views: p.slots.views ?? [] })
  const slots: SlotsPayload = {}
  const base: SlotShas = {}
  if (next.schema) { slots.schema = next.schema; base.schema = p.shas.schema }
  if (next.views) { slots.views = next.views; base.views = p.shas.views }
  return api<SaveResult>(`/api/pages/${colId}`, { method: 'PUT', body: { base, slots } })
}

export function newId(prefix: string) {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return prefix + [...bytes].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 10)
}

export interface MoveTarget { parentId: string | null, workspaceId?: string, prevId?: string | null, nextId?: string | null }
export function movePage(id: string, to: MoveTarget, quiet = false) {
  return api<{ parentId: string | null, sortKey: string, workspaceId: string }>(`/api/pages/${id}/move`, { body: to, quiet, timeout: quiet ? 20_000 : undefined })
}
