import { useEffect, useReducer } from 'react'
import { SYS } from '@/shared/model'
import type { PageCard, PageData } from './api'
import { onLive } from './live'

// Covers and descriptions of the pages on a canvas. A canvas brings those already on it along (see pageCache.ts);
// a page put on it later, or changed since, is read on its own, which also leaves it ready to open.

const cards = new Map<string, PageCard>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

/** `ids` are all the pages asked for: one without an entry has neither cover nor description. */
export function applyCards(ids: string[], got: Record<string, PageCard>) {
  for (const id of ids) cards.set(id, got[id] ?? {})
  emit()
}

const cardOf = ({ slots: { props } }: PageData): PageCard => {
  const text = (k: string) => typeof props?.[k] === 'string' ? props[k] as string : undefined
  return { cover: text(SYS.cover), description: text(SYS.description) }
}

/** A page's card; undefined until it is known. `read` is only asked for a page nothing brought along. */
export function usePageCard(id: string | null, read: (id: string) => Promise<PageData>): PageCard | undefined {
  const [, update] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { listeners.add(update); return () => { listeners.delete(update) } }, [])
  useEffect(() => {
    if (!id) return
    const load = () => void read(id).then(data => { cards.set(id, cardOf(data)); emit() }).catch(() => {})
    if (!cards.has(id)) load()
    return onLive(m => { if (m.type === 'page' && m.pageId === id) load() })
  }, [id])
  return id ? cards.get(id) : undefined
}
