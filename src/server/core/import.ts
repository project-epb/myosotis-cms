import { isNull, sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { createPage, materialize } from './pages'
import { uploadFile } from './files'
import type { CollectionSchema, Props, ViewDef } from '@/shared/model'

// Bulk import (gated by DEV_IMPORT). The bundle is produced by scripts/notion/convert.ts:
// ids are pre-assigned so relations and mentions can point forward; files use placeholder keys
// (`file:<key>` in bodies, `<key>` in files props) that are swapped for real file ids here.

export interface ImportBundle {
  reset?: boolean
  pages: {
    id: string
    parentId: string | null
    kind: 'page' | 'collection'
    title: string
    main: string
    props?: Props
    schema?: CollectionSchema
    views?: ViewDef[]
    createdAt?: number
    sortKey?: string
  }[]
  files: { key: string, name: string, mime: string, base64: string }[]
}

/**
 * Dev/migration import. Large bundles are sent in batches (each request stays well inside Worker limits):
 * pages must arrive parent-first; `reset` only on the first batch. Files are uploaded separately through
 * /api/files and their ids passed in `fileIds` (placeholder key → file id).
 */
export async function importBundle(db: DB, bucket: R2Bucket, userId: string, workspaceId: string, bundle: ImportBundle & { fileIds?: Record<string, string> }) {
  if (bundle.reset) {
    for (const table of [t.page, t.revision, t.slot, t.content, t.propValue, t.relation, t.pageLink, t.pageSlug, t.pageAccess, t.pageGrant, t.fileRef, t.viewOwner]) await db.delete(table)
    await db.run(sql`delete from page_fts`)
  }
  const keyToId = new Map<string, string>(Object.entries(bundle.fileIds ?? {}))
  for (const f of bundle.files ?? []) {
    const bin = Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0))
    const row = await uploadFile(db, bucket, workspaceId, bin.buffer, f.name, f.mime)
    keyToId.set(f.key, row.id)
  }
  const swapBody = (md: string) => md.replace(/file:(fk_[A-Za-z0-9]+)/g, (m, key) => keyToId.has(key) ? `file:${keyToId.get(key)}` : m)
  const swapProps = (props: Props = {}) => Object.fromEntries(Object.entries(props).map(([k, v]) =>
    [k, Array.isArray(v) ? v.map(x => keyToId.get(x) ?? x) : typeof v === 'string' ? swapBody(v) : v]))

  for (const p of bundle.pages) {
    await createPage(db, {
      id: p.id, userId, parentId: p.parentId, workspaceId, kind: p.kind, title: p.title, createdAt: p.createdAt, sortKey: p.sortKey,
      main: swapBody(p.main), props: swapProps(p.props), schema: p.schema, views: p.views,
    })
  }
  return { pages: bundle.pages.length, files: bundle.files?.length ?? 0 }
}

/** Second migration pass: relations, titles and links are only complete once every page exists. */
export async function rematerializeAll(db: DB, offset: number, limit: number) {
  const ids = await db.select({ id: t.page.id }).from(t.page).where(isNull(t.page.deletedAt)).orderBy(t.page.id).limit(limit).offset(offset)
  for (const { id } of ids) await materialize(db, id)
  return { done: ids.length }
}
