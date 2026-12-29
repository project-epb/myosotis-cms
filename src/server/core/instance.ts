import { count, eq } from 'drizzle-orm'
import { fileIdOf } from '@/shared/file-ref'
import { bumpSharedEpoch } from '../cache'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError } from './pages'

/** What every visitor may know about this instance: shown on the login page and in the tab title. */
export interface InstanceInfo {
  name: string
  /** An image URL or `upload:<id>`; null uses the built-in icon. */
  icon: string | null
  /** True while the instance has no account yet and the deployer opened registration. */
  canRegister: boolean
  /** GitHub sign-in is configured. */
  github: boolean
}

export const DEFAULT_NAME = 'Myosotis'
const NAME_MAX = 40

export async function readSetting<T>(db: DB, key: string): Promise<T | undefined> {
  const [row] = await db.select().from(t.setting).where(eq(t.setting.key, key))
  return row ? JSON.parse(row.value) as T : undefined
}

export async function writeSetting(db: DB, key: string, value: unknown) {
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

export async function instanceInfo(db: DB, allowRegister: string | undefined, github: boolean): Promise<InstanceInfo> {
  return {
    github,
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
    if (icon && !/^[0-9A-Z]{26}$/.test(fileIdOf(icon) ?? '') && !/^https:\/\/\S+$/.test(icon)) throw new HttpError(400, '图标须是上传的图片或 https 地址')
    await writeSetting(db, 'icon', icon)
    // Cached public pages name it as their icon.
    await bumpSharedEpoch(db)
  }
}
