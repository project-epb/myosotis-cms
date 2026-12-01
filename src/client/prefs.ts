import { useSyncExternalStore } from 'react'
import { api } from './api'

/** Reading preferences stored on the server, so every device of the owner shares them. */
export interface Prefs {
  mentionIcons: boolean
  font: 'serif' | 'sans' | 'mono'
  treeFollow: boolean
  peekMode: 'side' | 'center' | 'page'
}

export const FONT_LABEL: Record<Prefs['font'], string> = { serif: '衬线', sans: '无衬线', mono: '等宽' }
export const PEEK_MODE_LABEL: Record<Prefs['peekMode'], string> = { side: '侧边预览', center: '居中预览', page: '整页' }

// Defaults match the server's, so the first paint before /api/prefs answers looks the same in the common case.
let prefs: Prefs = { mentionIcons: true, font: 'serif', treeFollow: true, peekMode: 'side' }
// Depends on the fonts installed on this machine, so it never leaves the browser.
// The product's former name; renaming the key would reset this setting on every device.
const CUSTOM_FONT_KEY = 'sili.customFont'
let customFont = localStorage.getItem(CUSTOM_FONT_KEY) ?? ''
const listeners = new Set<() => void>()

function applyFont() {
  const css = customFont.trim() || `var(--font-${prefs.font})`
  document.documentElement.style.setProperty('--body-font', css)
}

function set(next: Prefs) {
  prefs = next
  applyFont()
  listeners.forEach(l => l())
}

export const loadPrefs = () => api<Prefs>('/api/prefs').then(set)

export async function savePrefs(patch: Partial<Prefs>) {
  const before = prefs
  set({ ...prefs, ...patch })
  try { set(await api<Prefs>('/api/prefs', { method: 'PUT', body: patch })) } catch (e) { set(before); throw e }
}

export function setCustomFont(value: string) {
  customFont = value
  if (value.trim()) localStorage.setItem(CUSTOM_FONT_KEY, value)
  else localStorage.removeItem(CUSTOM_FONT_KEY)
  applyFont()
  listeners.forEach(l => l())
}

applyFont()

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs)
export const useCustomFont = () => useSyncExternalStore(subscribe, () => customFont)
