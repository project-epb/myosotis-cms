import { useEffect, useReducer } from 'react'
import { api, type PageCard } from './api'
import { heardSince, onLive, type LiveMessage } from './live'
import { rereadSoon } from './liveRows'
import { wsApi } from './store'
import { UNKNOWN_PAGE } from '@/shared/mentions'

// The image and words that stand for a page, for its cards on canvases and its hover preview. A canvas brings those of
// the pages on it along (see pageCache.ts); any other is read when it is asked for.

/** `card` is null for a page that is gone or not visible; `at` is when it was asked for, 0 for this browser's copy; `stale`: changed since. */
const cards = new Map<string, { card: PageCard | null, at: number, stale: boolean }>()
/** Pages whose card is on screen, and how often. */
const watched = new Map<string, number>()
const inflight = new Map<string, Promise<PageCard | null>>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

/** Whether a message may change a page's card: the page itself, or one its text names (spec: 2026-12-26-page-text, 13). */
export function changesCard(m: LiveMessage, id: string, card: PageCard | null): boolean {
  if (m.type === 'code') return false
  if (m.type === 'reconnect' || !m.pageId) return true
  const named = m.pageId === id || !!card?.names?.includes(m.pageId)
  // Pages below changed with it: who may see them, or whether they are there.
  if (m.type === 'page' ? !m.node : m.cascaded) return true
  if (m.type === 'tree') {
    if (!m.move) return true
    const { from, to } = m.move
    if (from === to) return false
    if (m.below !== 0 && (from === undefined || to === undefined || !m.node)) return true
  }
  // Someone named there may be back, or may be seen now.
  return named || ((!card || card.text.includes(UNKNOWN_PAGE)) && (m.type === 'page' ? !!m.created || !!m.seen?.users : m.move!.to !== undefined))
}

const again = rereadSoon(() => { for (const id of watched.keys()) if (cards.get(id)?.stale) void fetchCard(id).catch(() => {}) })
onLive(m => {
  // Whoever asks from now on needs an answer from after this.
  inflight.clear()
  for (const [id, held] of cards) if (!held.stale && changesCard(m, id, held.card)) { held.stale = true; if (watched.has(id)) again.doubt() }
})

/** The answer may lack what was heard since it was asked for. */
function store(id: string, card: PageCard | null, at: number) {
  const stale = !at || heardSince(at).some(m => changesCard(m, id, card))
  cards.set(id, { card, at, stale })
  if (at && stale && watched.has(id)) again.doubt()
}

export function applyCards(got: Record<string, PageCard>, at: number) {
  for (const [id, card] of Object.entries(got)) if (at >= (cards.get(id)?.at ?? 0)) store(id, card, at)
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
      for (const q of part) { const card = got[q.id] ?? null; if (at >= (cards.get(q.id)?.at ?? 0)) store(q.id, card, at); q.resolve(card) }
      emit()
    }).catch(e => part.forEach(q => q.reject(e)))
  }
}

/** A page's card: the one held, unless something changed since; null for a page that is gone or not visible. */
export async function readCard(id: string): Promise<PageCard | null> {
  const held = cards.get(id)
  return held && !held.stale ? held.card : fetchCard(id)
}

/** A page's card, kept up with the page; undefined until it is known. */
export function usePageCard(id: string | null): PageCard | undefined {
  const [, update] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { listeners.add(update); return () => { listeners.delete(update) } }, [])
  useEffect(() => {
    if (!id) return
    watched.set(id, (watched.get(id) ?? 0) + 1)
    // One from this browser's copy is on its way with the page.
    const held = cards.get(id)
    if (!held || (held.at && held.stale)) void fetchCard(id).catch(() => {})
    return () => { const left = watched.get(id)! - 1; if (left) watched.set(id, left); else watched.delete(id) }
  }, [id])
  return id ? cards.get(id)?.card ?? undefined : undefined
}
