import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

declare const guarded: unique symbol
/** A D1 binding that refuses writes while the instance is read-only. Made by core/read-only.ts alone, so no code can reach the database without the guard. */
export interface GuardedD1 { [guarded]: true }

export function getDb(d1: GuardedD1) {
  return drizzle(d1 as unknown as D1Database, { schema })
}
export type DB = ReturnType<typeof getDb>

// D1 binds at most 100 parameters per statement; split multi-row inserts and IN lists below that.
export function chunk<T>(items: T[], paramsPerItem: number): T[][] {
  const size = Math.max(1, Math.floor(90 / paramsPerItem))
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
