// Sort keys are plain strings compared bytewise (SQLite BINARY collation). New pages get a ULID,
// so appending stays O(1); dragging writes one key strictly between its neighbours.
// The alphabet is in ASCII order and is a superset of ULID's Crockford base32.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** A key strictly between a and b. `a` = '' means "before everything", `b` = null means "after everything". */
export function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`midpoint: ${a} >= ${b}`)
  if (b !== null) {
    let n = 0
    while ((a[n] ?? '0') === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0
  const db = b !== null ? DIGITS.indexOf(b[0]) : DIGITS.length
  if (da < 0 || db < 0) throw new Error(`midpoint: key outside alphabet: ${a} / ${b}`)
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return DIGITS[da] + midpoint(a.slice(1), null)
}

/**
 * Key for an item dropped between prev and next. When dropped at the end, a fresh ULID is used if it
 * still sorts after prev, so pages created later keep appearing after the dragged one.
 */
export function keyBetween(prev: string | null, next: string | null, freshUlid: string): string {
  if (next === null && (prev === null || freshUlid > prev)) return freshUlid
  return midpoint(prev ?? '', next)
}
