import { useEffect, useSyncExternalStore } from 'react'
import { api } from './api'
import { boot } from './boot'

export interface Me { id: string, name: string, email: string, instanceOwner: boolean }

let me: Me | null = null
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function applyMe(next: Me) {
  me = next
  listeners.forEach(l => l())
}

export const meNow = () => me

export function useMe(): Me | null {
  useEffect(() => { if (!me) boot().catch(() => {}) }, [])
  return useSyncExternalStore(subscribe, () => me)
}

/** After the person changes their own name. */
export const reloadMe = () => void api<Me>('/api/me').then(applyMe).catch(() => {})
