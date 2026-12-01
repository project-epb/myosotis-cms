import { count, eq } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError } from './pages'
import { bumpEpoch } from '../cache'

/** What every visitor may know about this instance: shown on the login page and in the tab title. */
export interface InstanceInfo {
  name: string
  /** An image URL or `file:<id>`; null uses the built-in icon. */
  icon: string | null
  /** True while the instance has no account yet and the deployer opened registration. */
  canRegister: boolean
}

export const DEFAULT_NAME = 'Myosotis'
const NAME_MAX = 40

async function readSetting<T>(db: DB, key: string): Promise<T | undefined> {
  const [row] = await db.select().from(t.setting).where(eq(t.setting.key, key))
  return row ? JSON.parse(row.value) as T : undefined
}

async function writeSetting(db: DB, key: string, value: unknown) {
  if (value === null) await db.delete(t.setting).where(eq(t.setting.key, key))
  else await db.insert(t.setting).values({ key, value: JSON.stringify(value) }).onConflictDoUpdate({ target: t.setting.key, set: { value: JSON.stringify(value) } })
}

/**
 * Registration exists only to create the first account, which becomes the owner. It needs the deployer's
 * consent (ALLOW_REGISTER=true) so a stranger cannot claim a fresh deployment, and closes by itself once
 * an account exists: every account has full access, so a second one must never be self-made.
 */
export async function canRegister(db: DB, allowRegister: string | undefined) {
  if (allowRegister !== 'true') return false
  const [{ n }] = await db.select({ n: count() }).from(t.user)
  return n === 0
}

export async function instanceInfo(db: DB, allowRegister: string | undefined): Promise<InstanceInfo> {
  return {
    name: (await readSetting<string>(db, 'name')) || DEFAULT_NAME,
    icon: (await readSetting<string>(db, 'icon')) ?? null,
    canRegister: await canRegister(db, allowRegister),
  }
}

export async function updateInstance(db: DB, patch: { name?: string | null, icon?: string | null }) {
  if (patch.name !== undefined) {
    const name = patch.name?.trim() || null
    if (name && [...name].length > NAME_MAX) throw new HttpError(400, `名称最多 ${NAME_MAX} 个字`)
    await writeSetting(db, 'name', name)
  }
  if (patch.icon !== undefined) {
    const icon = patch.icon?.trim() || null
    if (icon && !/^(file:[0-9A-Z]{26}|https:\/\/\S+)$/.test(icon)) throw new HttpError(400, '图标须是上传的图片或 https 地址')
    await writeSetting(db, 'icon', icon)
  }
}

/** The owner's reading preferences, shared by all their devices. Device-bound ones (sidebar width, custom font) stay in the browser. */
export interface Prefs {
  /** Show the target page's icon before internal links. */
  mentionIcons: boolean
  font: 'serif' | 'sans' | 'mono'
  /** Expand the sidebar tree to the open page. */
  treeFollow: boolean
  /** How a collection member opens from a view: side peek, centred peek, or the page itself. */
  peekMode: 'side' | 'center' | 'page'
}

export const DEFAULT_PREFS: Prefs = { mentionIcons: true, font: 'serif', treeFollow: true, peekMode: 'side' }
const FONTS: Prefs['font'][] = ['serif', 'sans', 'mono']
const PEEK_MODES: Prefs['peekMode'][] = ['side', 'center', 'page']

export async function readPrefs(db: DB): Promise<Prefs> {
  return { ...DEFAULT_PREFS, ...(await readSetting<Partial<Prefs>>(db, 'prefs')) }
}

export async function updatePrefs(db: DB, patch: Partial<Prefs>) {
  const next = await readPrefs(db)
  if (patch.mentionIcons !== undefined) next.mentionIcons = patch.mentionIcons === true
  if (patch.treeFollow !== undefined) next.treeFollow = patch.treeFollow === true
  if (patch.font !== undefined) {
    if (!FONTS.includes(patch.font)) throw new HttpError(400, '未知的字体')
    // Public and shared pages render with this font and are cached by epoch.
    if (patch.font !== next.font) await bumpEpoch(db)
    next.font = patch.font
  }
  if (patch.peekMode !== undefined) {
    if (!PEEK_MODES.includes(patch.peekMode)) throw new HttpError(400, '未知的打开方式')
    next.peekMode = patch.peekMode
  }
  await writeSetting(db, 'prefs', next)
  return next
}
