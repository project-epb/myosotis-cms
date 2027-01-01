import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
// Relative: drizzle-kit does not resolve the @/ alias.
import { LOG_ACTIONS, type LogDetail } from '../../shared/log'
import type { Face, WorkspaceCaps } from '../../shared/model'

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

// better-auth plugins: jwt (OAuth signing keys), passkey, and @better-auth/mcp (the OAuth provider). Generated
// with the better-auth CLI; column names must match what the plugins expect. Array and object columns are plain
// text holding JSON: on SQLite the adapter serializes them itself, and `mode: 'json'` here would encode them twice.
export const jwks = sqliteTable('jwks', {
  id: text().primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
  alg: text('alg'),
  crv: text('crv'),
});

export const passkey = sqliteTable(
  'passkey',
  {
    id: text().primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    aaguid: text('aaguid'),
  },
  t => [
    index('passkey_userId_idx').on(t.userId),
    index('passkey_credentialID_idx').on(t.credentialID),
  ],
);

export const oauthClient = sqliteTable(
  'oauth_client',
  {
    id: text().primaryKey(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: integer('disabled', { mode: 'boolean' }).default(false),
    skipConsent: integer('skip_consent', { mode: 'boolean' }),
    enableEndSession: integer('enable_end_session', { mode: 'boolean' }),
    subjectType: text('subject_type'),
    scopes: text('scopes'),
    clientCredentialsScopes: text('client_credentials_scopes'),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts'),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris'),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: integer(
      'backchannel_logout_session_required',
      { mode: 'boolean' },
    ),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types'),
    responseTypes: text('response_types'),
    requirePKCE: integer('require_pkce', { mode: 'boolean' }),
    dpopBoundAccessTokens: integer('dpop_bound_access_tokens', {
      mode: 'boolean',
    }).default(false),
    referenceId: text('reference_id'),
    metadata: text('metadata'),
  },
  t => [index('oauthClient_userId_idx').on(t.userId)],
);

export const oauthResource = sqliteTable('oauth_resource', {
  id: text().primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes'),
  customClaims: text('custom_claims'),
  dpopBoundAccessTokensRequired: integer('dpop_bound_access_tokens_required', {
    mode: 'boolean',
  }).default(false),
  disabled: integer('disabled', { mode: 'boolean' }).default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
  policyVersion: integer('policy_version').default(1),
  metadata: text('metadata'),
});

export const oauthClientResource = sqliteTable(
  'oauth_client_resource',
  {
    id: text().primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: 'cascade' }),
    metadata: text('metadata'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  },
  t => [
    index('oauthClientResource_clientId_idx').on(t.clientId),
    index('oauthClientResource_resourceId_idx').on(t.resourceId),
  ],
);

export const oauthRefreshToken = sqliteTable(
  'oauth_refresh_token',
  {
    id: text().primaryKey(),
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, {
      onDelete: 'set null',
    }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    revoked: integer('revoked', { mode: 'timestamp_ms' }),
    rotatedAt: integer('rotated_at', { mode: 'timestamp_ms' }),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: integer('rotation_replay_expires_at', {
      mode: 'timestamp_ms',
    }),
    authTime: integer('auth_time', { mode: 'timestamp_ms' }),
    confirmation: text('confirmation'),
    scopes: text('scopes').notNull(),
  },
  t => [
    index('oauthRefreshToken_clientId_idx').on(t.clientId),
    index('oauthRefreshToken_sessionId_idx').on(t.sessionId),
    index('oauthRefreshToken_userId_idx').on(t.userId),
    index('oauthRefreshToken_authorizationCodeId_idx').on(
      t.authorizationCodeId,
    ),
  ],
);

export const oauthAccessToken = sqliteTable(
  'oauth_access_token',
  {
    id: text().primaryKey(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => session.id, {
      onDelete: 'set null',
    }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    refreshId: text('refresh_id').references(() => oauthRefreshToken.id, {
      onDelete: 'cascade',
    }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    revoked: integer('revoked', { mode: 'timestamp_ms' }),
    confirmation: text('confirmation'),
    scopes: text('scopes').notNull(),
  },
  t => [
    index('oauthAccessToken_clientId_idx').on(t.clientId),
    index('oauthAccessToken_sessionId_idx').on(t.sessionId),
    index('oauthAccessToken_userId_idx').on(t.userId),
    index('oauthAccessToken_authorizationCodeId_idx').on(
      t.authorizationCodeId,
    ),
    index('oauthAccessToken_refreshId_idx').on(t.refreshId),
  ],
);

export const oauthConsent = sqliteTable(
  'oauth_consent',
  {
    id: text().primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources'),
    requestedUserInfoClaims: text('requested_user_info_claims'),
    scopes: text('scopes').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
  },
  t => [
    index('oauthConsent_clientId_idx').on(t.clientId),
    index('oauthConsent_userId_idx').on(t.userId),
  ],
);

export const oauthClientAssertion = sqliteTable('oauth_client_assertion', {
  id: text().primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * Derived from sys.slugs: one row per address, unique within the page's workspace.
 * Rows of trashed pages are removed, which is what frees their slugs.
 */
export const pageSlug = sqliteTable('page_slug', {
  workspaceId: text('workspace_id').notNull(),
  slug: text().notNull(),
  pageId: text('page_id').notNull(),
  position: integer().notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.slug] }), index('page_slug_page_idx').on(t.pageId)])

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

/** A workspace: a set of top-level pages with their own site, members, tokens and files. */
export const workspace = sqliteTable('workspace', {
  id: text().primaryKey(),
  name: text().notNull(),
  /** As sys.icon: an emoji, an image URL, or `upload:<id>`, with the part to show. */
  icon: text(),
  /** Short public name for the site URL (/s/<alias>); globally unique, see aliasProblem. */
  alias: text(),
  /** Public site settings as JSON: home page, indexing, canonical template (see SiteSettings). */
  site: text().notNull().default('{}'),
  /** Body font of this workspace's pages, in the admin and on public and shared pages. */
  font: text({ enum: ['serif', 'sans', 'mono'] }).notNull().default('serif'),
  /** Show the target page's icon before page mentions (admin, public and shared pages; never in CMS output). */
  mentionIcons: integer('mention_icons', { mode: 'boolean' }).notNull().default(true),
  /** How the emoji in page and workspace icons are drawn (spec: 2026-12-29-emoji-style). */
  emojiStyle: text('emoji_style', { enum: ['system', 'fluent', 'twemoji'] }).notNull().default('system'),
  /** The style page applied to every body in the admin and to the whole public site (spec: 2026-12-24-css-pages). */
  cssPageId: text('css_page_id'),
  /** Store uploaded pictures as they are, with where, when and with what they were taken (spec: 2026-12-26-strip-exif). */
  keepExif: integer('keep_exif', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
}, t => [uniqueIndex('workspace_alias_unique').on(t.alias)])

export const workspaceMember = sqliteTable('workspace_member', {
  workspaceId: text('workspace_id').notNull(),
  userId: text('user_id').notNull(),
  role: text({ enum: ['owner', 'member', 'guest'] }).notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.workspaceId, t.userId] }), index('workspace_member_user_idx').on(t.userId)])

/** A page shared with one person (Notion's "invite"); applies to its subtree unless a nearer grant says otherwise. Level: see ACCESS. */
export const pageGrant = sqliteTable('page_grant', {
  pageId: text('page_id').notNull(),
  userId: text('user_id').notNull(),
  level: integer().notNull(),
}, t => [primaryKey({ columns: [t.pageId, t.userId] }), index('page_grant_user_idx').on(t.userId)])

/**
 * Derived from page_grant and page.created_by: each person's personal access to each page, inherited down the
 * tree. Lets reads filter by access in SQL. Rebuilt for a subtree on create, move, restore and grant changes.
 */
export const pageAccess = sqliteTable('page_access', {
  pageId: text('page_id').notNull(),
  userId: text('user_id').notNull(),
  level: integer().notNull(),
}, t => [primaryKey({ columns: [t.pageId, t.userId] }), index('page_access_user_idx').on(t.userId, t.level)])

/** Which workspaces may see and use a file. Bytes are stored once per sha256; visibility is per workspace. */
export const fileWorkspace = sqliteTable('file_workspace', {
  fileId: text('file_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
}, t => [primaryKey({ columns: [t.fileId, t.workspaceId] }), index('file_workspace_ws_idx').on(t.workspaceId)])

/** Unlisted read links to a page, independent of visibility (core/share.ts); deleting the row revokes the link. */
export const shareLink = sqliteTable('share_link', {
  token: text().primaryKey(),
  pageId: text('page_id').notNull(),
  createdAt: integer('created_at').notNull(),
  /** Reaches what the page shows: components, included pages, a deck's theme, rows of collections. */
  contents: integer({ mode: 'boolean' }).notNull().default(false),
  /** Reaches the pages below it. */
  subpages: integer({ mode: 'boolean' }).notNull().default(false),
  /** Whose access `contents` and `subpages` go by: who last set them. Null on links older than both. */
  grantedBy: text('granted_by'),
  /** When it stops working (ms); null: never. Every read of a link checks it (liveShare in core/share.ts). */
  expiresAt: integer('expires_at'),
}, t => [index('share_link_page_idx').on(t.pageId)])

// ---- content (MediaWiki MCR style) ----

export const page = sqliteTable('page', {
  id: text().primaryKey(),
  parentId: text('parent_id'),
  kind: text({ enum: ['page', 'collection'] }).notNull(),
  /** Same as the parent's; a top-level page's is chosen when it is created or moved. */
  workspaceId: text('workspace_id').notNull(),
  createdBy: text('created_by'),
  // title / slug / access are materialized from the props slot (sys.*); the slot is the truth.
  title: text().notNull().default(''),
  slug: text(),
  /** Effective member default access (ACCESS level): own sys.access, else inherited; top level defaults to none. */
  memberAccess: integer('member_access').notNull().default(0),
  /** Effective "published to the web": own sys.public, else inherited. */
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(false),
  sortKey: text('sort_key').notNull(),
  latestRevId: text('latest_rev_id'),
  /** The body's first picture that can stand for the page, else its first video whose cover can (core/page-text.ts). */
  coverFile: text('cover_file'),
  /** Mirror of sys.icon so the tree needs no join. */
  icon: text(),
  /** UTF-8 bytes of the latest body, ignoring surrounding whitespace; 0 marks an empty page. */
  bodyLen: integer('body_len').notNull().default(0),
  /** Different pictures in the latest body; 0 unless it is Markdown. */
  imageCount: integer('image_count').notNull().default(0),
  /** Mirror of sys.contentModel, so the tree can show a component page as one. */
  contentModel: text('content_model', { enum: ['markdown', 'tsx', 'css', 'canvas', 'slides'] }).notNull().default('markdown'),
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
  index('page_workspace_idx').on(t.workspaceId, t.sortKey),
  // The sidebar tree lists live children a page at a time and counts them from this index alone.
  index('page_live_parent_idx').on(t.parentId, t.sortKey).where(sql`deleted_at is null`),
  // The sidebar's top level, a page at a time; page_workspace_idx would walk every page of the workspace.
  index('page_live_root_idx').on(t.workspaceId, t.sortKey).where(sql`parent_id is null and deleted_at is null`),
  // The CMS page list, in id order, a slice at a time without sorting the whole workspace.
  index('page_live_id_idx').on(t.workspaceId, t.id).where(sql`deleted_at is null`),
  // 最近更新 in the page picker.
  index('page_recent_idx').on(t.workspaceId, t.updatedAt).where(sql`deleted_at is null`),
  // Collections to embed or relate to.
  index('page_collection_idx').on(t.workspaceId).where(sql`kind = 'collection' and deleted_at is null`),
])

/**
 * A page's words, written by materialize() and read through core/page-text.ts. Apart from `page`, whose rows are read
 * by the hundred for trees and lists. A page mentioned without a label stands in them as a mark holding its id
 * (shared/page-text.ts), so neither column may be sent out as it is.
 */
export const pageText = sqliteTable('page_text', {
  pageId: text('page_id').primaryKey(),
  /** The whole body and the text property values. */
  text: text().notNull(),
  /** The opening of the body. */
  excerpt: text().notNull(),
})

export const revision = sqliteTable('revision', {
  id: text().primaryKey(),
  pageId: text('page_id').notNull(),
  parentRevId: text('parent_rev_id'),
  userId: text('user_id').notNull(),
  comment: text().notNull().default(''),
  /** Who wrote it: `web` for the editor, `agent:<token name>` for anything using a token or a connected app, AI or not. Only same-source edits coalesce. */
  source: text().notNull().default('web'),
  /** Closed when the editor left the page; later edits start a new revision instead of merging. */
  sealed: integer({ mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  // Last write inside the coalescing window; equals createdAt for a revision written once.
  updatedAt: integer('updated_at').notNull(),
}, t => [index('revision_page_idx').on(t.pageId, t.createdAt)])

/** What was done to pages, newest first on /recent (core/log.ts). Outlives the page: rows stay after a purge. */
export const log = sqliteTable('log', {
  /** The revision's id for a content change, so edits merged into that revision update one row. */
  id: text().primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  pageId: text('page_id').notNull(),
  /** The page's title at the time. */
  title: text().notNull(),
  action: text({ enum: LOG_ACTIONS }).notNull(),
  userId: text('user_id').notNull(),
  /** As in `revision.source`. */
  source: text().notNull().default('web'),
  revId: text('rev_id'),
  /** Change of the body's length; null when the action does not touch the body. */
  delta: integer(),
  comment: text().notNull().default(''),
  detail: text({ mode: 'json' }).$type<LogDetail>(),
  at: integer().notNull(),
}, t => [index('log_recent_idx').on(t.workspaceId, t.at, t.id)])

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
  /** Written only in internal text properties, so websites must not hear of it. */
  internal: integer({ mode: 'boolean' }).notNull().default(false),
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
  /** Pixel size: of images, read from the header at upload; of videos, as shown, noted along with a cover. Null when unknown. */
  width: integer(),
  height: integer(),
  /** The largest face in the picture (see Face); null until a browser has looked for one. */
  face: text({ mode: 'json' }).$type<Face>(),
  /** Whether a cover is stored for the video; false when a browser could not read it, null until one has tried. */
  poster: integer({ mode: 'boolean' }),
}, t => [
  uniqueIndex('file_sha256_unique').on(t.sha256),
  // Pictures still to be looked at: asked for whenever the admin opens, and nearly always none.
  index('file_unseen_idx').on(t.id).where(sql`face is null and mime like 'image/%'`),
  index('file_no_poster_idx').on(t.id).where(sql`poster is null and mime like 'video/%'`),
])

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
  /** The person it acts for; it never exceeds their access. */
  userId: text('user_id').notNull(),
  /**
   * Scope, one of: every workspace the creator belongs to (both null); the listed workspaces; one page and its
   * subtree (`pageId`, in whatever workspace that page is). Only workspaces the creator still belongs to count.
   */
  workspaceIds: text('workspace_ids', { mode: 'json' }).$type<string[]>(),
  /** With `workspaceIds`: levels that differ from `cap`, by workspace. Null when all are the same. */
  workspaceCaps: text('workspace_caps', { mode: 'json' }).$type<WorkspaceCaps>(),
  /** Upper bound of what it may do, see TOKEN_CAPS in shared/model; where `workspaceCaps` names a workspace, that counts there instead. */
  cap: text({ enum: ['public', 'view', 'edit', 'full'] }).notNull(),
  pageId: text('page_id'),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
}, t => [uniqueIndex('api_token_hash_unique').on(t.tokenHash)])

/**
 * What an OAuth app granted the `content` scope may do, one row per person and app; the same level and scope as an
 * api_token (spec: 2026-12-20-oauth-and-passkey). Read on every request, so editing or deleting it takes effect
 * before the app's access token expires. Apps that only sign people in have no row.
 */
export const oauthGrant = sqliteTable('oauth_grant', {
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull().references(() => oauthClient.clientId, { onDelete: 'cascade' }),
  workspaceIds: text('workspace_ids', { mode: 'json' }).$type<string[]>(),
  workspaceCaps: text('workspace_caps', { mode: 'json' }).$type<WorkspaceCaps>(),
  cap: text({ enum: ['public', 'view', 'edit', 'full'] }).notNull(),
  pageId: text('page_id'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  lastUsedAt: integer('last_used_at'),
}, t => [primaryKey({ columns: [t.userId, t.clientId] })])

/**
 * The TSX body that runs under TSX_MODE=review, one row per page (spec: 2026-12-21-page-components). It names a
 * body by content, so a revision that later merges more edits never widens what was approved. Kept out of the
 * page's slots: saving a page can never approve its own code.
 */
export const codeApproval = sqliteTable('code_approval', {
  pageId: text('page_id').primaryKey(),
  contentSha1: text('content_sha1').notNull(),
  approvedBy: text('approved_by').notNull(),
  approvedAt: integer('approved_at').notNull(),
})
