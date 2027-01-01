import { and, eq } from 'drizzle-orm'
import type { DB } from './db'
import * as t from './db/schema'
import type { Actor } from './core/access'
import type { TokenCap, WorkspaceCaps } from '@/shared/model'
import { CONTENT_SCOPE } from './auth'

// OAuth apps (spec: 2026-12-20-oauth-and-passkey). better-auth's provider keeps clients, consents and tokens; what an
// app granted `content` may do lives in oauth_grant, shaped like an api_token and checked by the same rules.

export interface GrantScope { cap: TokenCap, workspaceIds: string[] | null, workspaceCaps: WorkspaceCaps | null, pageId: string | null }

/**
 * An access token's actor: the person, inside the scope they granted this app. Null when there is no grant (never
 * made, or revoked), or when the token predates it: a code or refresh racing a revoke must not come back to life
 * when the app is authorized again. Editing a grant keeps its `createdAt`, so tokens survive edits.
 */
export async function grantActor(db: DB, userId: string, clientId: string, issuedAt: number, ctx: { waitUntil(p: Promise<unknown>): void, readOnly: boolean }): Promise<Extract<Actor, { kind: 'token' }> | null> {
  const [row] = await db.select({ grant: t.oauthGrant, name: t.oauthClient.name }).from(t.oauthGrant)
    .innerJoin(t.oauthClient, eq(t.oauthClient.clientId, t.oauthGrant.clientId))
    .where(and(eq(t.oauthGrant.userId, userId), eq(t.oauthGrant.clientId, clientId)))
  // `iat` is whole seconds; a token minted in the grant's own second is still after it.
  if (!row || (issuedAt + 1) * 1000 < row.grant.createdAt) return null
  if (!ctx.readOnly) ctx.waitUntil(db.update(t.oauthGrant).set({ lastUsedAt: Date.now() }).where(and(eq(t.oauthGrant.userId, userId), eq(t.oauthGrant.clientId, clientId))))
  const g = row.grant
  return { kind: 'token', userId, workspaceIds: g.pageId ? null : g.workspaceIds, cap: g.cap, workspaceCaps: g.workspaceCaps, pageId: g.pageId, name: row.name || clientId }
}

export async function saveGrant(db: DB, userId: string, clientId: string, scope: GrantScope) {
  const now = Date.now()
  await db.insert(t.oauthGrant).values({ userId, clientId, ...scope, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: [t.oauthGrant.userId, t.oauthGrant.clientId], set: { ...scope, updatedAt: now } })
}

/**
 * Everything the person gave one app: consent, grant and every token. The app's JWT access tokens stay valid until
 * they expire, but without a grant they reach nothing, and without a consent the next authorization asks again.
 */
export async function revokeApp(db: DB, userId: string, clientId: string) {
  await db.batch([
    db.delete(t.oauthGrant).where(and(eq(t.oauthGrant.userId, userId), eq(t.oauthGrant.clientId, clientId))),
    db.delete(t.oauthConsent).where(and(eq(t.oauthConsent.userId, userId), eq(t.oauthConsent.clientId, clientId))),
    db.delete(t.oauthAccessToken).where(and(eq(t.oauthAccessToken.userId, userId), eq(t.oauthAccessToken.clientId, clientId))),
    db.delete(t.oauthRefreshToken).where(and(eq(t.oauthRefreshToken.userId, userId), eq(t.oauthRefreshToken.clientId, clientId))),
  ])
}

/** The apps a person has authorized, newest first, with what each may do with content (null: sign-in only). */
export async function listConnections(db: DB, userId: string) {
  const rows = await db.select({
    clientId: t.oauthConsent.clientId, scopes: t.oauthConsent.scopes, consentedAt: t.oauthConsent.createdAt,
    name: t.oauthClient.name, icon: t.oauthClient.icon, uri: t.oauthClient.uri, redirectUris: t.oauthClient.redirectUris,
    grant: t.oauthGrant, pageTitle: t.page.title,
  }).from(t.oauthConsent)
    .innerJoin(t.oauthClient, eq(t.oauthClient.clientId, t.oauthConsent.clientId))
    .leftJoin(t.oauthGrant, and(eq(t.oauthGrant.userId, t.oauthConsent.userId), eq(t.oauthGrant.clientId, t.oauthConsent.clientId)))
    .leftJoin(t.page, eq(t.page.id, t.oauthGrant.pageId))
    .where(eq(t.oauthConsent.userId, userId))
  // A consent row per resource set is possible; one entry per app.
  const byClient = new Map<string, (typeof rows)[number]>()
  for (const r of rows) if (!byClient.has(r.clientId)) byClient.set(r.clientId, r)
  // A grant whose consent was removed another way (better-auth's own delete-consent) still works, so it must
  // still show up here to be revoked.
  const orphans = await db.select({
    clientId: t.oauthGrant.clientId, name: t.oauthClient.name, icon: t.oauthClient.icon, uri: t.oauthClient.uri, redirectUris: t.oauthClient.redirectUris,
    grant: t.oauthGrant, pageTitle: t.page.title,
  }).from(t.oauthGrant)
    .innerJoin(t.oauthClient, eq(t.oauthClient.clientId, t.oauthGrant.clientId))
    .leftJoin(t.page, eq(t.page.id, t.oauthGrant.pageId))
    .where(eq(t.oauthGrant.userId, userId))
  for (const o of orphans) if (!byClient.has(o.clientId)) byClient.set(o.clientId, { ...o, scopes: JSON.stringify([CONTENT_SCOPE]), consentedAt: new Date(o.grant.createdAt) })
  return [...byClient.values()].map(r => ({
    clientId: r.clientId,
    name: r.name || r.clientId,
    icon: r.icon,
    // Where the app lives, for telling apps apart: its own URI, else the host it is redirected back to.
    host: hostOf(r.uri) ?? hostOf(jsonList(r.redirectUris)[0]),
    scopes: jsonList(r.scopes),
    consentedAt: r.consentedAt?.getTime() ?? null,
    grant: r.grant ? { cap: r.grant.cap, workspaceIds: r.grant.workspaceIds, workspaceCaps: r.grant.workspaceCaps, pageId: r.grant.pageId, pageTitle: r.pageTitle, lastUsedAt: r.grant.lastUsedAt } : null,
  })).sort((a, b) => (b.consentedAt ?? 0) - (a.consentedAt ?? 0))
}

/** better-auth stores arrays as JSON text on SQLite. */
export const jsonList = (v: string | null): string[] => v ? JSON.parse(v) : []

function hostOf(url: string | null | undefined) {
  if (!url) return null
  try { return new URL(url).host || null } catch { return null }
}
