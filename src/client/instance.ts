import { useSyncExternalStore } from 'react'
import { api } from './api'
import { isImageRef, refUrl } from '@/shared/model'

export interface InstanceInfo { name: string, icon: string | null, canRegister: boolean, github: boolean }

const DEFAULT: InstanceInfo = { name: 'Myosotis', icon: null, canRegister: false, github: false }
let info = DEFAULT
const listeners = new Set<() => void>()

export const DEFAULT_ICON = '/icon.svg'
/** The instance icon as an image URL (uploaded files are served from /files). */
export const iconUrl = (icon: string | null) => icon && isImageRef(icon) ? refUrl(icon, id => `/files/${id}?w=320`) : DEFAULT_ICON

function apply(next: InstanceInfo) {
  info = next
  document.title = next.name
  let link = document.querySelector<HTMLLinkElement>('link[rel=icon]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.href = iconUrl(next.icon)
  listeners.forEach(l => l())
}

export const loadInstance = () => api<InstanceInfo>('/api/instance').then(apply)
export const saveInstance = (patch: { name?: string | null, icon?: string | null }) =>
  api<InstanceInfo>('/api/instance', { method: 'PUT', body: patch }).then(apply)

export function useInstance(): InstanceInfo {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => info)
}
