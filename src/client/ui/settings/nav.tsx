import { useEffect, useSyncExternalStore } from 'react'
import { NavLink } from 'react-router'
import { Globe, Import, Trash2, Info, KeyRound, Server, Settings2, SlidersHorizontal, UserRound, Users, type LucideIcon } from 'lucide-react'
import { api } from '../../api'
import { useCurrentWorkspace, useWorkspaces, type WorkspaceInfo } from '../../store'
import { cx } from '../primitives'

export interface Me { id: string, name: string, email: string, instanceOwner: boolean }

// /api/me is read once per tab: the sidebar and the settings page both need it.
let me: Me | null = null
let meRequest: Promise<void> | null = null
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function useMe(): Me | null {
  useEffect(() => {
    meRequest ??= api<Me>('/api/me').then(m => { me = m; listeners.forEach(l => l()) }).catch(() => { meRequest = null })
  }, [])
  return useSyncExternalStore(subscribe, () => me)
}

/** After the person changes their own name. */
export function reloadMe() {
  meRequest = api<Me>('/api/me').then(m => { me = m; listeners.forEach(l => l()) }).catch(() => { meRequest = null })
}

export type SettingsGroup = 'workspace' | 'me' | 'admin' | 'about'
/** An empty label: the group shows no heading. */
export const GROUP_LABEL: Record<SettingsGroup, string> = { workspace: '工作区', me: '个人', admin: '网站管理', about: '' }

export interface SettingsTab { group: SettingsGroup, id: string, label: string, icon: LucideIcon, path: string }

// Holds the attribution (ATTRIBUTION.md): every reader must be able to open it.
export const TRASH_PATH = '/settings/workspace/trash'
export const ABOUT_PATH = '/settings/about'

const tab = (group: SettingsGroup, id: string, label: string, icon: LucideIcon): SettingsTab => ({ group, id, label, icon, path: `/settings/${group}/${id}` })

/** The tabs this reader may open, in display order. Visibility mirrors what the server lets each role change. */
export function settingsTabs(role: WorkspaceInfo['role'] | null, instanceOwner: boolean): SettingsTab[] {
  const tabs: SettingsTab[] = []
  if (role) {
    tabs.push(tab('workspace', 'general', '基本', Settings2))
    if (role !== 'guest') tabs.push(tab('workspace', 'members', '成员', Users), tab('workspace', 'import', '导入', Import))
    if (role === 'owner') tabs.push(tab('workspace', 'tokens', 'API Token', KeyRound), tab('workspace', 'site', '公开站点', Globe))
    // Everyone: the list holds only the pages the reader could delete.
    tabs.push(tab('workspace', 'trash', '回收站', Trash2))
  }
  tabs.push(tab('me', 'prefs', '偏好', SlidersHorizontal), tab('me', 'account', '账号', UserRound))
  if (instanceOwner) tabs.push(tab('admin', 'instance', '实例', Server))
  tabs.push({ group: 'about', id: 'about', label: '关于', icon: Info, path: ABOUT_PATH })
  return tabs
}

/**
 * Null until both /api/me and the workspace list have answered: deciding earlier would treat a deep link to a
 * workspace or admin tab as forbidden and redirect it away.
 */
export function useSettingsTabs(): SettingsTab[] | null {
  const ws = useCurrentWorkspace()
  const loaded = useWorkspaces().length > 0
  const m = useMe()
  return m && loaded ? settingsTabs(ws?.role ?? null, m.instanceOwner) : null
}

// Where "返回工作区" leads: the last address outside the settings. Per tab, and it survives a reload inside the settings.
const APP_PATH_KEY = 'myo.settingsReturn'
export const rememberAppPath = (path: string) => sessionStorage.setItem(APP_PATH_KEY, path)
export const lastAppPath = () => sessionStorage.getItem(APP_PATH_KEY) ?? '/'

/** Grouped tab list: the sidebar while in settings, and the settings home on phones. */
export function SettingsNav({ large }: { large?: boolean }) {
  const tabs = useSettingsTabs()
  const ws = useCurrentWorkspace()
  if (!tabs) return null
  const groups = [...new Set(tabs.map(t => t.group))]
  return (
    <div className={large ? 'space-y-6' : 'space-y-4 pt-1'}>
      {groups.map(g => (
        <div key={g}>
          {GROUP_LABEL[g] && (
            <div className={cx('px-2 mb-1 text-muted truncate', large ? 'text-[13px]' : 'text-[11px] uppercase tracking-wider')}>
              {GROUP_LABEL[g]}{g === 'workspace' && ws ? <span className="normal-case tracking-normal"> · {ws.name}</span> : null}
            </div>
          )}
          <ul className={large ? 'rounded-lg border border-line divide-y divide-line overflow-hidden' : ''}>
            {tabs.filter(t => t.group === g).map(t => (
              <li key={t.id}>
                <NavLink to={t.path} className={({ isActive }) => cx('flex items-center gap-2 text-ink-soft hover:text-ink',
                  large ? 'px-3 h-11 text-[15px] bg-surface' : cx('px-2 h-7 rounded text-[14px]', isActive ? 'bg-accent-soft text-ink' : 'hover:bg-sunken'))}>
                  <t.icon size={large ? 16 : 14} className="text-muted shrink-0" />
                  {t.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
