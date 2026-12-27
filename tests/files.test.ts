import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { serveFile, uploadFile } from '../src/server/core/files'

/** The part of R2 the file code uses. */
function memoryBucket() {
  const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>, httpMetadata: { contentType?: string } }>()
  return { objects, bucket: {
    get: async (key: string, o?: { range?: { offset: number, length: number } }) => {
      const x = objects.get(key)
      return x ? { body: o?.range ? x.bytes.slice(o.range.offset, o.range.offset + o.range.length) : x.bytes, httpMetadata: x.httpMetadata } : null
    },
    put: async (key: string, bytes: Uint8Array<ArrayBuffer>, o?: { httpMetadata?: { contentType?: string } }) => { objects.set(key, { bytes: bytes.slice(), httpMetadata: o?.httpMetadata ?? {} }) },
    delete: async (keys: string | string[]) => { for (const k of [keys].flat()) objects.delete(k) },
  } as unknown as R2Bucket }
}

function setup() {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const db = drizzle(sqlite) as unknown as DB
  ;(db as unknown as { batch: unknown }).batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0), ('V', 'v', 0)`)
  return { sqlite, db, ...memoryBucket() }
}

describe('a Range of a file', () => {
  const ask = async (range?: string) => {
    const { db, bucket } = setup()
    const { id } = await uploadFile(db, bucket, 'W', new TextEncoder().encode('0123456789').buffer as ArrayBuffer, 'a.txt', 'text/plain')
    const r = await serveFile(db, bucket, undefined, false, id, undefined, range)
    return [r.status, r.headers.get('content-range'), await r.text()]
  }
  test('both ends, an open end, the last bytes, an end past the file', async () => {
    expect(await ask('bytes=0-1')).toEqual([206, 'bytes 0-1/10', '01'])
    expect(await ask('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await ask('bytes=-3')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await ask('bytes=-99')).toEqual([206, 'bytes 0-9/10', '0123456789'])
    expect(await ask('bytes=8-99')).toEqual([206, 'bytes 8-9/10', '89'])
  })
  test('outside the file', async () => {
    expect(await ask('bytes=10-')).toEqual([416, 'bytes */10', ''])
    expect(await ask('bytes=-0')).toEqual([416, 'bytes */10', ''])
  })
  test('none, several or a malformed one: the whole file', async () => {
    for (const range of [undefined, 'bytes=0-1,3-4', 'bytes=5-2', 'bytes=-', 'items=0-1']) expect(await ask(range)).toEqual([200, null, '0123456789'])
  })
})
