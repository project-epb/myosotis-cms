import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

export function getDb(d1: D1Database) {
  return drizzle(d1, { schema })
}
export type DB = ReturnType<typeof getDb>

// D1 binds at most 100 parameters per statement; split multi-row inserts and IN lists below that.
export function chunk<T>(items: T[], paramsPerItem: number): T[][] {
  const size = Math.max(1, Math.floor(90 / paramsPerItem))
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
