import { useEffect, useReducer } from 'react'
import { api, type PageCard } from './api'
import { onLive } from './live'
import { wsApi } from './store'

// The image and words that stand for a page, for its cards on canvases and its hover preview. A canvas brings those of
// the pages on it along (see pageCache.ts); any other is read when it is asked for.

/** `card` is null for a page that is gone or not visible; `at` is when it was asked for, 0 for this browser's copy. */
const cards = new Map<string, { card: PageCard | null, at: number }>()
const inflight = new Map<string, Promise<PageCard | null>>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

/** Any change may show in any card: its text names other pages by their titles. */
let changedAt = 0
onLive(() => { changedAt = Date.now(); inflight.clear() })

export function applyCards(got: Record<string, PageCard>, at: number) {
  for (const [id, card] of Object.entries(got)) if (at >= (cards.get(id)?.at ?? 0)) cards.set(id, { card, at })
  emit()
}

let queue: { id: string, resolve: (card: PageCard | null) => void, reject: (e: unknown) => void }[] = []

/** A page's card as the server has it now. Calls in the same moment go out in one request. */
function fetchCard(id: string): Promise<PageCard | null> {
  const running = inflight.get(id)
  if (running) return running
  const p = new Promise<PageCard | null>((resolve, reject) => {
    if (!queue.length) setTimeout(flush, 0)
    queue.push({ id, resolve, reject })
  }).finally(() => { if (inflight.get(id) === p) inflight.delete(id) })
  inflight.set(id, p)
  return p
}
function flush() {
  const all = queue
  queue = []
  for (let i = 0; i < all.length; i += 500) {
    const part = all.slice(i, i + 500), at = Date.now()
    api<Record<string, PageCard>>(wsApi('/cards'), { body: { ids: part.map(q => q.id) } }).then(got => {
      for (const q of part) { const card = got[q.id] ?? null; cards.set(q.id, { card, at }); q.resolve(card) }
      emit()
    }).catch(e => part.forEach(q => q.reject(e)))
  }
}

/** A page's card: the one held, unless something changed since; null for a page that is gone or not visible. */
export async function readCard(id: string): Promise<PageCard | null> {
  const held = cards.get(id)
  return held && held.at > changedAt ? held.card : fetchCard(id)
}

/** A page's card, kept up with the page; undefined until it is known. */
export function usePageCard(id: string | null): PageCard | undefined {
  const [, update] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { listeners.add(update); return () => { listeners.delete(update) } }, [])
  useEffect(() => {
    if (!id) return
    const load = () => void fetchCard(id).catch(() => {})
    if (!cards.has(id)) load()
    return onLive(m => { if (m.type === 'page' && m.pageId === id) load() })
  }, [id])
  return id ? cards.get(id)?.card ?? undefined : undefined
}
