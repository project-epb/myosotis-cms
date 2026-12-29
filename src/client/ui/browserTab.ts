import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { faviconUrl } from '@/shared/favicon'
import { documentTitle } from '@/shared/page-meta'
import { useInstance } from '../instance'
import { titleOf, useCurrentWorkspace, useTreeVersion } from '../store'
import { useSettingsTabs } from './settings/nav'

/** Sets the browser tab's title and icon. */
export function useBrowserTab(title: string, icon: string) {
  useEffect(() => { document.title = title }, [title])
  useEffect(() => { document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = icon }, [icon])
}

const PLACES: Record<string, string> = { files: '文件', recent: '最近更改', settings: '设置', trash: '回收站', oauth: '授权' }

/** What is open in the app, named after the page and its workspace. */
export function useAppTab() {
  const instance = useInstance(), ws = useCurrentWorkspace()
  const { pathname } = useLocation()
  const [, root, id, sub] = pathname.split('/')
  useTreeVersion()
  // Opening a page brings its entry along. Until then, and for a page that is not there, the workspace alone.
  const title = root === 'p' ? titleOf(id) : null
  const setting = useSettingsTabs()?.find(t => t.path === pathname)
  const site = ws?.name ?? instance.name
  const page = root !== 'p' ? setting?.label ?? PLACES[root]
    : typeof title !== 'string' ? null
    : `${title.trim() || '未命名'}${sub === 'history' ? '：历史' : sub === 'graph' ? '：关系图' : ''}`
  useBrowserTab(page ? documentTitle(page, site) : site, faviconUrl(ws?.icon, instance.icon, ws?.emojiStyle))
}
