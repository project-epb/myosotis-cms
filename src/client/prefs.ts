import { useSyncExternalStore } from 'react'
import { api } from './api'
import type { BodyFont } from '@/shared/model'

/** The signed-in person's interface habits, stored on the server so all their devices share them. */
export interface Prefs {
  treeFollow: boolean
  peekMode: 'side' | 'center' | 'page'
}

export const PEEK_MODE_LABEL: Record<Prefs['peekMode'], string> = { side: '侧边预览', center: '居中预览', page: '整页' }

// Defaults match the server's, so the first paint before the server answers looks the same in the common case.
let prefs: Prefs = { treeFollow: true, peekMode: 'side' }
// Body font: this browser's custom font, else the current workspace's. The custom one depends on the fonts
// installed on this machine, so it never leaves the browser.
// The product's former name; renaming the key would reset this setting on every device.
const CUSTOM_FONT_KEY = 'sili.customFont'
let customFont = localStorage.getItem(CUSTOM_FONT_KEY) ?? ''
let workspaceFont: BodyFont = 'serif'
const listeners = new Set<() => void>()

function applyFont() {
  const css = customFont.trim() || `var(--font-${workspaceFont})`
  document.documentElement.style.setProperty('--body-font', css)
}

/** The value now, for event handlers; a component that shows it uses usePrefs. */
export const getPrefs = () => prefs

export function applyPrefs(next: Prefs) {
  prefs = next
  listeners.forEach(l => l())
}

export async function savePrefs(patch: Partial<Prefs>) {
  const before = prefs
  applyPrefs({ ...prefs, ...patch })
  try { applyPrefs(await api<Prefs>('/api/prefs', { method: 'PUT', body: patch })) } catch (e) { applyPrefs(before); throw e }
}

export function setCustomFont(value: string) {
  customFont = value
  if (value.trim()) localStorage.setItem(CUSTOM_FONT_KEY, value)
  else localStorage.removeItem(CUSTOM_FONT_KEY)
  applyFont()
  listeners.forEach(l => l())
}

/** Follows the workspace switcher (see Layout). */
export function setWorkspaceFont(font: BodyFont) {
  if (font === workspaceFont) return
  workspaceFont = font
  applyFont()
}

applyFont()

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs)
export const useCustomFont = () => useSyncExternalStore(subscribe, () => customFont)
