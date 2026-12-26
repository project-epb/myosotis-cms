import { useSyncExternalStore } from 'react'
import { api } from './api'
import { fileUrl, isImageRef, refUrl } from '@/shared/model'

export type TsxMode = 'off' | 'review' | 'dangerously-full-access'
/** server/core/code.ts CodePolicy. */
export interface CodePolicy { mode: TsxMode, from: 'setting' | 'env' | 'default', safe: boolean }
export interface InstanceInfo { name: string, icon: string | null, canRegister: boolean, github: boolean, code: CodePolicy, /** Style pages load (ENABLE_CSS_PAGES). */ css: boolean }

const DEFAULT: InstanceInfo = { name: 'Myosotis', icon: null, canRegister: false, github: false, code: { mode: 'off', from: 'default', safe: false }, css: false }
let info = DEFAULT
const listeners = new Set<() => void>()

export const DEFAULT_ICON = '/icon.svg'
/** The instance icon as an image URL (uploaded files are served from /files). */
export const iconUrl = (icon: string | null) => icon && isImageRef(icon) ? refUrl(icon, id => fileUrl(id, 320)) : DEFAULT_ICON

export function applyInstance(next: InstanceInfo) {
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

export const loadInstance = () => api<InstanceInfo>('/api/instance').then(applyInstance)
export const saveInstance = (patch: { name?: string | null, icon?: string | null }) =>
  api<Omit<InstanceInfo, 'code' | 'css'>>('/api/instance', { method: 'PUT', body: patch }).then(next => applyInstance({ ...info, ...next }))
/** Needs a fresh sign-in (the server answers SESSION_NOT_FRESH otherwise). Null returns to the environment's value. */
export const saveTsxMode = (mode: TsxMode | null) =>
  api<CodePolicy>('/api/instance/tsx-mode', { method: 'PUT', body: { mode } }).then(code => applyInstance({ ...info, code }))
export const instanceNow = () => info

export function useInstance(): InstanceInfo {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, () => info)
}
