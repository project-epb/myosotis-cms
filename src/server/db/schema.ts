import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

// ---- better-auth ----

export const user = sqliteTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(now),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(now),
}, t => [uniqueIndex('user_email_unique').on(t.email)])

export const account = sqliteTable('account', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text(),
  password: text(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(now),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(now),
}, t => [index('account_user_id_idx').on(t.userId)])

export const session = sqliteTable('session', {
  id: text().primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  token: text().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(now),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(now),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
}, t => [uniqueIndex('session_token_unique').on(t.token), index('session_user_id_idx').on(t.userId)])

export const verification = sqliteTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().default(now),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull().default(now),
}, t => [index('verification_identifier_idx').on(t.identifier)])

// better-auth rate limiting. Kept in D1 because Worker isolates do not share memory, so the default
// in-memory counter would let a brute-forcer spread attempts across isolates.
export const rateLimit = sqliteTable('rate_limit', {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: integer('last_request').notNull(),
})

/**
 * Derived from sys.slugs: one row per address, unique within a workspace (the page's top-level ancestor).
 * Rows of trashed pages are removed, which is what frees their slugs.
 */
export const pageSlug = sqliteTable('page_slug', {
  rootId: text('root_id').notNull(),
  slug: text().notNull(),
  pageId: text('page_id').notNull(),
  position: integer().notNull(),
}, t => [primaryKey({ columns: [t.rootId, t.slug] }), index('page_slug_page_idx').on(t.pageId)])

/** Small key/value counters. `epoch` goes up on every content change; read caches key on it. */
/** Instance settings the owner edits in the settings page: key → JSON value. */
export const setting = sqliteTable('setting', {
  key: text().primaryKey(),
  value: text().notNull(),
})

export const meta = sqliteTable('meta', {
  key: text().primaryKey(),
  value: integer().notNull(),
})

/** Short public name of a workspace for its site URL (/s/<alias>): one per workspace, globally unique. */
export const workspaceAlias = sqliteTable('workspace_alias', {
  alias: text().primaryKey(),
  rootId: text('root_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [uniqueIndex('workspace_alias_root_unique').on(t.rootId)])

/** Unlisted read links for single pages, independent of visibility; deleting the row revokes the link. */
export const shareLink = sqliteTable('share_link', {
  token: text().primaryKey(),
  pageId: text('page_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [index('share_link_page_idx').on(t.pageId)])

// ---- content (MediaWiki MCR style) ----

export const page = sqliteTable('page', {
  id: text().primaryKey(),
  parentId: text('parent_id'),
  kind: text({ enum: ['page', 'collection'] }).notNull(),
  // title / slug / visibility are materialized from the props slot (sys.*); the slot is the truth.
  title: text().notNull().default(''),
  slug: text(),
  /** Effective visibility: own sys.visibility, else inherited from the parent. */
  visibility: text({ enum: ['private', 'workspace', 'workspace_edit', 'public'] }).notNull().default('private'),
  sortKey: text('sort_key').notNull(),
  latestRevId: text('latest_rev_id'),
  // First uploaded image in the body; gallery views can use it as the card cover.
  coverFile: text('cover_file'),
  /** Mirror of sys.icon so the tree needs no join. */
  icon: text(),
  /** UTF-8 bytes of the latest body, ignoring surrounding whitespace; 0 marks an empty page. */
  bodyLen: integer('body_len').notNull().default(0),
  /**
   * This page's rowid in page_fts, assigned once from meta.fts_seq. FTS5 finds a row by rowid directly but
   * scans the whole index for a column match (`where page_id = ?`), so writes and deletes go by this.
   * Not the page's own rowid: that one may change on VACUUM (text primary key).
   */
  ftsRowid: integer('fts_rowid'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
}, t => [
  index('page_parent_idx').on(t.parentId, t.sortKey),
  // The sidebar tree (live pages in sort order) walks this instead of scanning the table, trash included, and sorting.
  index('page_live_sort_idx').on(t.sortKey).where(sql`deleted_at is null`),
])

export const revision = sqliteTable('revision', {
  id: text().primaryKey(),
  pageId: text('page_id').notNull(),
  parentRevId: text('parent_rev_id'),
  userId: text('user_id').notNull(),
  comment: text().notNull().default(''),
  /** Who wrote it: `web` for the editor, `agent:<token name>` for MCP. Only same-source edits coalesce. */
  source: text().notNull().default('web'),
  /** Closed when the editor left the page; later edits start a new revision instead of merging. */
  sealed: integer({ mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  // Last write inside the coalescing window; equals createdAt for a revision written once.
  updatedAt: integer('updated_at').notNull(),
}, t => [index('revision_page_idx').on(t.pageId, t.createdAt)])

export const slot = sqliteTable('slot', {
  revId: text('rev_id').notNull(),
  role: text().notNull(),
  contentSha1: text('content_sha1').notNull(),
}, t => [primaryKey({ columns: [t.revId, t.role] }), index('slot_content_idx').on(t.contentSha1)])

// Content is addressed by its sha1, so identical bodies share one row.
export const content = sqliteTable('content', {
  sha1: text().primaryKey(),
  size: integer().notNull(),
  body: text().notNull(),
  createdAt: integer('created_at').notNull(),
})

// ---- derived tables (rebuildable from slots) ----

export const propValue = sqliteTable('prop_value', {
  pageId: text('page_id').notNull(),
  propertyId: text('property_id').notNull(),
  valueJson: text('value_json').notNull(),
  valueText: text('value_text'),
  valueNum: real('value_num'),
}, t => [primaryKey({ columns: [t.pageId, t.propertyId] })])

export const relation = sqliteTable('relation', {
  fromPage: text('from_page').notNull(),
  propertyId: text('property_id').notNull(),
  toPage: text('to_page').notNull(),
  position: integer().notNull().default(0),
}, t => [primaryKey({ columns: [t.fromPage, t.propertyId, t.toPage] }), index('relation_to_idx').on(t.toPage)])

/** Which collection owns a view id, so an embedded `::view{#id}` resolves in one row instead of reading every collection. */
export const viewOwner = sqliteTable('view_owner', {
  viewId: text('view_id').primaryKey(),
  collectionId: text('collection_id').notNull(),
}, t => [index('view_owner_collection_idx').on(t.collectionId)])

export const pageLink = sqliteTable('page_link', {
  fromPage: text('from_page').notNull(),
  toPage: text('to_page').notNull(),
}, t => [primaryKey({ columns: [t.fromPage, t.toPage] }), index('page_link_to_idx').on(t.toPage)])

// ---- files ----

export const file = sqliteTable('file', {
  id: text().primaryKey(),
  r2Key: text('r2_key').notNull(),
  sha256: text().notNull(),
  size: integer().notNull(),
  mime: text().notNull(),
  name: text().notNull(),
  createdAt: integer('created_at').notNull(),
  orphanSince: integer('orphan_since'),
  /** Pixel size for images, read from the header at upload; null when unknown. */
  width: integer(),
  height: integer(),
}, t => [uniqueIndex('file_sha256_unique').on(t.sha256)])

// Which content rows mention which files. Content is immutable, so this is written once per content.
export const fileRef = sqliteTable('file_ref', {
  contentSha1: text('content_sha1').notNull(),
  fileId: text('file_id').notNull(),
}, t => [primaryKey({ columns: [t.contentSha1, t.fileId] }), index('file_ref_file_idx').on(t.fileId)])

// ---- CMS ----

export const apiToken = sqliteTable('api_token', {
  id: text().primaryKey(),
  name: text().notNull(),
  tokenHash: text('token_hash').notNull(),
  /** Access role, see ROLES in shared/model. */
  scope: text({ enum: ['public_reader', 'reader', 'editor', 'admin'] }).notNull().default('public_reader'),
  /** Workspace (top-level page) the token is limited to; null for all. */
  rootId: text('root_id'),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
}, t => [uniqueIndex('api_token_hash_unique').on(t.tokenHash)])
