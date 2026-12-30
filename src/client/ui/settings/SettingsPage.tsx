import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { ChevronLeft } from 'lucide-react'
import { api } from '../../api'
import { MEMBER_ROLE_LABEL } from '@/shared/model'
import { useCurrentWorkspace } from '../../store'
import { useMediaQuery } from '../primitives'
import { MOBILE_QUERY } from '../Layout'
import { GROUP_LABEL, SettingsNav, useSettingsTabs, type SettingsTab } from './nav'
import { useMe } from '../../me'
import { Members, PublicSite, WorkspaceGeneral, type WorkspaceDetail } from './workspace'
import { Shares } from './shares'
import { Trash } from './trash'
import { Stats } from './stats'
import { Instance, TsxModeSetting } from './admin'
import { Apps } from './apps'
import { Account, Preferences } from './me'
import { PoweredBy } from './PoweredBy'
import { ImportTab } from './import'

/** `/settings/<group>/<tab>`. The sidebar shows the tab list meanwhile; on phones `/settings` itself is that list. */
export function SettingsPage() {
  const rest = useParams()['*'] ?? ''
  const tabs = useSettingsTabs()
  const mobile = useMediaQuery(MOBILE_QUERY)
  if (!tabs) return null
  if (!rest && mobile) {
    return (
      <Shell title="设置">
        <SettingsNav large />
      </Shell>
    )
  }
  const tab = tabs.find(t => t.path === `/settings/${rest}`)
  // Unknown, or not visible to this reader (another role, another workspace): their first tab.
  if (!tab) return <Navigate to={tabs[0].path} replace />
  return <TabPage tab={tab} back={mobile} />
}

function Shell({ title, eyebrow, back, children }: { title: string, eyebrow?: string, back?: boolean, children: ReactNode }) {
  return (
    <div className="max-w-3xl mx-auto px-5 sm:px-10 pt-14 sm:pt-16 pb-24">
      {back && <Link to="/settings" className="inline-flex items-center gap-0.5 -ml-1 mb-3 text-[13px] text-muted hover:text-ink"><ChevronLeft size={15} /> 设置</Link>}
      {eyebrow && <div className="text-[13px] text-muted mb-1">{eyebrow}</div>}
      <h1 className="font-serif text-2xl font-semibold tracking-wide mb-6">{title}</h1>
      {children}
    </div>
  )
}

function TabPage({ tab, back }: { tab: SettingsTab, back: boolean }) {
  const ws = useCurrentWorkspace()
  const me = useMe()
  const eyebrow = tab.group === 'workspace' && ws ? `${GROUP_LABEL.workspace} · ${ws.name} · ${MEMBER_ROLE_LABEL[ws.role]}` : GROUP_LABEL[tab.group] || undefined
  return (
    <Shell title={tab.label} eyebrow={eyebrow} back={back}>
      {tab.group === 'workspace' ? <WorkspaceTab id={tab.id} />
        : tab.path === '/settings/me/prefs' ? <Preferences />
        : tab.path === '/settings/me/account' ? me && <Account me={me} />
        : tab.path === '/settings/admin/instance' ? <><Instance /><TsxModeSetting /></>
        : tab.path === '/settings/admin/apps' ? <Apps />
        : <PoweredBy />}
    </Shell>
  )
}

function WorkspaceTab({ id }: { id: string }) {
  const ws = useCurrentWorkspace()
  const [detail, setDetail] = useState<WorkspaceDetail | null>(null)
  const reload = () => ws ? api<WorkspaceDetail>(`/api/workspaces/${ws.id}`).then(setDetail) : Promise.resolve()
  useEffect(() => { setDetail(null); void reload() }, [ws?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (id === 'members') return <Members key={ws?.id} />
  if (id === 'shares') return <Shares key={ws?.id} />
  if (id === 'trash') return <Trash key={ws?.id} />
  if (id === 'stats') return <Stats key={ws?.id} />
  if (id === 'import') return <ImportTab key={ws?.id} />
  if (!detail) return null
  if (id === 'site') return <PublicSite ws={detail} onSaved={reload} />
  return <WorkspaceGeneral ws={detail} editable={detail.role === 'owner'} onSaved={reload} />
}
