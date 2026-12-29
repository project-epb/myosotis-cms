import { and, asc, eq } from 'drizzle-orm'
import { ulid } from 'ulid'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError, loadPage } from './pages'
import { bumpEpoch } from '../cache'
import { EMOJI_STYLES, type EmojiStyle } from '@/shared/emoji-style'
import { BODY_FONTS, aliasProblem, contentModelOf, iconProblem, type BodyFont, type MemberRole } from '@/shared/model'

export interface SiteSettings {
  /** Page shown at /s/<workspace>. Must be public to show. */
  home?: string
  index?: boolean
  /** e.g. https://example.com/wiki/{slug} */
  canonical?: string
}

export type Workspace = typeof t.workspace.$inferSelect

export const siteOf = (ws: Workspace): SiteSettings => {
  try { const v = JSON.parse(ws.site); return v && typeof v === 'object' ? v : {} } catch { return {} }
}

export async function getWorkspace(db: DB, id: string): Promise<Workspace | null> {
  const [ws] = await db.select().from(t.workspace).where(eq(t.workspace.id, id))
  return ws ?? null
}

/** A workspace by id or alias (aliases are lowercase). */
export async function resolveWorkspace(db: DB, seg: string): Promise<Workspace | null> {
  const [byAlias] = await db.select().from(t.workspace).where(eq(t.workspace.alias, seg.toLowerCase()))
  return byAlias ?? await getWorkspace(db, seg)
}

export async function createWorkspace(db: DB, userId: string, name: string) {
  const clean = name.trim() || '未命名工作区'
  const id = ulid()
  const now = Date.now()
  await db.batch([
    db.insert(t.workspace).values({ id, name: clean, createdAt: now }),
    db.insert(t.workspaceMember).values({ workspaceId: id, userId, role: 'owner', createdAt: now }),
  ])
  return id
}

/** The workspaces a person belongs to, oldest first. Someone in none (a fresh account) gets one. */
export async function listWorkspaces(db: DB, userId: string) {
  const rows = () => db.select({ id: t.workspace.id, name: t.workspace.name, icon: t.workspace.icon, alias: t.workspace.alias, font: t.workspace.font, mentionIcons: t.workspace.mentionIcons, emojiStyle: t.workspace.emojiStyle, cssPageId: t.workspace.cssPageId, role: t.workspaceMember.role })
    .from(t.workspaceMember).innerJoin(t.workspace, eq(t.workspace.id, t.workspaceMember.workspaceId))
    .where(eq(t.workspaceMember.userId, userId)).orderBy(asc(t.workspace.createdAt))
  const list = await rows()
  if (list.length) return list
  await createWorkspace(db, userId, '我的工作区')
  return rows()
}

export async function updateWorkspace(db: DB, id: string, patch: { name?: string, icon?: string | null, font?: BodyFont, mentionIcons?: boolean, emojiStyle?: EmojiStyle, cssPageId?: string | null, keepExif?: boolean }) {
  const set: Partial<Workspace> = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new HttpError(400, '名称不能为空')
    if ([...name].length > 40) throw new HttpError(400, '名称最多 40 个字')
    set.name = name
  }
  if (patch.icon !== undefined) {
    const problem = patch.icon ? iconProblem(patch.icon) : null
    if (problem) throw new HttpError(400, problem)
    set.icon = patch.icon || null
  }
  if (patch.font !== undefined) {
    if (!BODY_FONTS.includes(patch.font)) throw new HttpError(400, '未知的字体')
    set.font = patch.font
  }
  if (patch.emojiStyle !== undefined) {
    if (!EMOJI_STYLES.includes(patch.emojiStyle)) throw new HttpError(400, '未知的 emoji 风格')
    set.emojiStyle = patch.emojiStyle
  }
  if (patch.mentionIcons !== undefined) set.mentionIcons = patch.mentionIcons === true
  if (patch.keepExif !== undefined) set.keepExif = patch.keepExif === true
  if (patch.cssPageId !== undefined) {
    if (patch.cssPageId && await workspaceCss(db, { id, cssPageId: patch.cssPageId }) === null) throw new HttpError(400, '全局 CSS 须是这个工作区里的样式页')
    set.cssPageId = patch.cssPageId || null
  }
  if (Object.keys(set).length) await db.update(t.workspace).set(set).where(eq(t.workspace.id, id))
  await bumpEpoch(db, id)
  return getWorkspace(db, id)
}

/** The workspace's global CSS as written; null without one, or when its page is trashed or no longer a style page. */
export async function workspaceCss(db: DB, ws: Pick<Workspace, 'id' | 'cssPageId'>): Promise<string | null> {
  if (!ws.cssPageId) return null
  const loaded = await loadPage(db, ws.cssPageId).catch(() => null)
  if (!loaded || loaded.page.deletedAt || loaded.page.workspaceId !== ws.id || contentModelOf(loaded.slots.props) !== 'css') return null
  return loaded.slots.main ?? ''
}

export async function updateSite(db: DB, id: string, site: SiteSettings) {
  const clean: SiteSettings = {}
  if (site.home) {
    const [home] = await db.select({ workspaceId: t.page.workspaceId }).from(t.page).where(eq(t.page.id, site.home))
    if (!home || home.workspaceId !== id) throw new HttpError(400, '首页不在这个工作区')
    clean.home = site.home
  }
  if (site.index) clean.index = true
  if (site.canonical?.trim()) {
    if (!/^https?:\/\/\S+$/.test(site.canonical.trim())) throw new HttpError(400, 'canonical 模板须是 http(s) 地址')
    clean.canonical = site.canonical.trim()
  }
  await db.update(t.workspace).set({ site: JSON.stringify(clean) }).where(eq(t.workspace.id, id))
  await bumpEpoch(db, id)
  return clean
}

/** Throws unless `raw` is a valid alias that this workspace may take. Returns it normalised. */
export async function assertAliasFree(db: DB, id: string, raw: string) {
  const alias = raw.trim().toLowerCase()
  const problem = aliasProblem(alias)
  if (problem) throw new HttpError(400, problem)
  const [taken] = await db.select({ id: t.workspace.id }).from(t.workspace).where(eq(t.workspace.alias, alias))
  if (taken && taken.id !== id) throw new HttpError(409, `别名「${alias}」已被占用`)
  return alias
}

/** Claim or change a workspace's alias; first come, first served. Changing releases the old one. */
export async function setAlias(db: DB, id: string, raw: string) {
  const alias = await assertAliasFree(db, id, raw)
  await db.update(t.workspace).set({ alias }).where(eq(t.workspace.id, id))
  await bumpEpoch(db, id)
  return { alias }
}

export async function releaseAlias(db: DB, id: string) {
  await db.update(t.workspace).set({ alias: null }).where(eq(t.workspace.id, id))
  await bumpEpoch(db, id)
  return { alias: null }
}

export async function listMembers(db: DB, id: string) {
  return db.select({ userId: t.user.id, name: t.user.name, email: t.user.email, role: t.workspaceMember.role })
    .from(t.workspaceMember).innerJoin(t.user, eq(t.user.id, t.workspaceMember.userId))
    .where(eq(t.workspaceMember.workspaceId, id)).orderBy(asc(t.workspaceMember.createdAt))
}

export async function assertRole(db: DB, workspaceId: string, userId: string, roles: MemberRole[]) {
  const [m] = await db.select({ role: t.workspaceMember.role }).from(t.workspaceMember)
    .where(and(eq(t.workspaceMember.workspaceId, workspaceId), eq(t.workspaceMember.userId, userId)))
  // Not a member looks the same as no such workspace.
  if (!m) throw new HttpError(404, '工作区不存在')
  if (!roles.includes(m.role)) throw new HttpError(403, '需要工作区所有者权限')
  return m.role
}
