import type { GuardedD1 } from '../db'
import { parseReadOnly, readOnlyText, type ReadOnly } from '@/shared/read-only'
import { HttpError } from './pages'

// Read-only mode (spec: 2026-12-27-read-only-mode). Writes are refused at the D1 and R2 bindings rather than in the
// routes, so one that forgot to ask still cannot write. Code gets the guarded bindings only.

export interface ReadOnlyEnv {
  /** Why nothing can be changed for now, for people to read; unset or empty: normal. Only a deployment changes it. */
  READ_ONLY?: string
}
export const readOnlyOf = (env: ReadOnlyEnv) => parseReadOnly(env.READ_ONLY)

export class ReadOnlyError extends HttpError {
  constructor(readonly state: ReadOnly) { super(503, `${readOnlyText(state)}这次操作没有生效。`, { code: 'read_only', reason: state.reason }) }
}

/** For work better refused before it starts: a body to read, a file to fetch, a ticket to sign. */
export function assertWritable(env: ReadOnlyEnv) {
  const state = readOnlyOf(env)
  if (state) throw new ReadOnlyError(state)
}

/** The refusal of one request's or room's writes. */
export class WriteGuard {
  /** A write was refused. Libraries answer that with errors of their own, which do not say why. */
  refused = false
  readonly state: ReadOnly | null
  constructor(env: ReadOnlyEnv) { this.state = readOnlyOf(env) }
  refuse(): Promise<never> {
    this.refused = true
    return Promise.reject(new ReadOnlyError(this.state!))
  }
}

/** Whether a statement may change data. Unsure counts as yes. */
export function isWrite(query: string) {
  const q = query.replace(/^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)+/, '')
  if (/^select\b/i.test(q)) return false
  return !/^with\b/i.test(q) || /\b(insert|update|delete|replace\s+into)\b/i.test(q)
}

/** The D1 binding, refusing every write while read-only; a batch with a write in it does not run at all. */
export function guardD1(d1: D1Database, guard: WriteGuard): GuardedD1 {
  if (!guard.state) return d1 as unknown as GuardedD1
  const refuse = () => guard.refuse()
  // Refused when run, not when prepared: preparing is synchronous, and callers only expect a rejected promise.
  const refused = { bind: () => refused, run: refuse, all: refuse, first: refuse, raw: refuse }
  return {
    prepare: (query: string) => isWrite(query) ? refused : d1.prepare(query),
    batch: (stmts: unknown[]) => stmts.includes(refused) ? refuse() : d1.batch(stmts as D1PreparedStatement[]),
  } as unknown as GuardedD1
}

const BUCKET_READS = new Set<PropertyKey>(['get', 'head', 'list'])
/** The R2 binding, likewise. */
export function guardBucket(bucket: R2Bucket, guard: WriteGuard): R2Bucket {
  if (!guard.state) return bucket
  return new Proxy(bucket, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target)
      if (typeof v !== 'function') return v
      return BUCKET_READS.has(prop) ? v.bind(target) : () => guard.refuse()
    },
  })
}
