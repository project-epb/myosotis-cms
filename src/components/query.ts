// myo:query. Filtering, sorting and paging run on the server for the same reader (spec: page components);
// only the requested rows come back.
import { useEffect, useState } from 'react'
import type { PageMeta } from '../shared/page-meta'
import { api, credential } from './context'

export interface Row {
  id: string, title: string, slug: string | null, createdAt: number, updatedAt: number, images: number
  icon: PageMeta['icon'], cover: string | null, bodyImage: string | null
  properties: Record<string, unknown>
}
export interface Result { total: number, rows: Row[] }
type Op = 'is' | 'is_not' | 'contains' | 'empty' | 'not_empty' | 'gt' | 'lt'
interface Spec { view?: string, where: [string, Op, unknown?][], sort: [string, 'asc' | 'desc'][], limit: number, offset: number }

export class Query implements PromiseLike<Result> {
  constructor(readonly collection: string, readonly spec: Spec = { where: [], sort: [], limit: 10, offset: 0 }) {}
  private with(patch: Partial<Spec>) { return new Query(this.collection, { ...this.spec, ...patch }) }
  /** Start from a saved view: its filters apply, its sorts unless sort() is used. */
  view(id: string) { return this.with({ view: id }) }
  /** A list of values with `is`, `is_not` or `contains`: any of them (`is_not`: none). */
  where(property: string, op: Op, value?: unknown) { return this.with({ where: [...this.spec.where, [property, op, value]] }) }
  sort(property: string, direction: 'asc' | 'desc' = 'asc') { return this.with({ sort: [...this.spec.sort, [property, direction]] }) }
  /** 1–50, default 10. */
  limit(n: number) { return this.with({ limit: n }) }
  offset(n: number) { return this.with({ offset: n }) }
  get key() { return this.collection + JSON.stringify(this.spec) }
  async fetch(): Promise<Result> {
    const res = await fetch(api(`/api/query/${encodeURIComponent(this.collection)}?q=${encodeURIComponent(JSON.stringify(this.spec))}&${credential()}`), { credentials: 'same-origin' })
    const data = await res.json().catch(() => null) as (Result & { error?: string }) | null
    if (!res.ok || !data) throw new Error(data?.error ?? `查询失败（${res.status}）`)
    return data
  }
  then<A = Result, B = never>(ok?: ((r: Result) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.fetch().then(ok, fail)
  }
}

export function query(collection: string) { return new Query(collection) }

/** The rows of `q`, refetched when the query changes. */
export function useQuery(q: Query | null | undefined) {
  const key = q?.key ?? ''
  const [state, setState] = useState<{ data?: Result, error?: Error, loading: boolean }>({ loading: !!q })
  useEffect(() => {
    if (!q) return
    let live = true
    setState(s => ({ ...s, loading: true }))
    q.fetch().then(data => live && setState({ data, loading: false }), (error: Error) => live && setState({ error, loading: false }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return state
}

