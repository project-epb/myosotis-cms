import type { DB } from '../db'
import { HttpError } from './pages'
import { readSetting, writeSetting } from './instance'

/** One person's interface habits, shared by all their devices. Device-bound ones (sidebar width, custom font) stay in the browser. */
export interface Prefs {
  /** Expand the sidebar tree to the open page. */
  treeFollow: boolean
  /** How a collection member opens from a view: side peek, centred peek, or the page itself. */
  peekMode: 'side' | 'center' | 'page'
}

export const DEFAULT_PREFS: Prefs = { treeFollow: true, peekMode: 'side' }
const PEEK_MODES: Prefs['peekMode'][] = ['side', 'center', 'page']
export const prefsKey = (userId: string) => `prefs:${userId}`

export async function readPrefs(db: DB, userId: string): Promise<Prefs> {
  return { ...DEFAULT_PREFS, ...(await readSetting<Partial<Prefs>>(db, prefsKey(userId))) }
}

export async function updatePrefs(db: DB, userId: string, patch: Partial<Prefs>) {
  const next = await readPrefs(db, userId)
  if (patch.treeFollow !== undefined) next.treeFollow = patch.treeFollow === true
  if (patch.peekMode !== undefined) {
    if (!PEEK_MODES.includes(patch.peekMode)) throw new HttpError(400, '未知的打开方式')
    next.peekMode = patch.peekMode
  }
  await writeSetting(db, prefsKey(userId), next)
  return next
}
