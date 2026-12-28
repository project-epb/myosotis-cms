import { ulid } from 'ulid'
import { rewriteIds } from '../copy'
import type { BundlePage } from './html'

/**
 * A copy of the bundle under new random ids, for an import that must not touch what an earlier import created.
 * Every page and view id of the bundle is replaced wherever it appears (parents, bodies, relation values and
 * targets, view embeds), so links inside the bundle still connect; ids from outside the bundle stay as they are.
 */
export function freshIds<T extends Pick<BundlePage, 'id' | 'views'>>(pages: T[]): T[] {
  const map = new Map<string, string>()
  for (const p of pages) {
    map.set(p.id, ulid())
    for (const v of p.views ?? []) map.set(v.id, ulid())
  }
  return rewriteIds(pages, map)
}
