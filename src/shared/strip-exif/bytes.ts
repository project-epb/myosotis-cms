// Reading and changing bytes, shared by the formats.

export const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))
export const bytes = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0))
export const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
export const u16 = (n: number) => Uint8Array.of(n >> 8, n)
export const u32 = (n: number) => Uint8Array.of(n >>> 24, n >> 16, n >> 8, n)
export const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
export const utf8 = { read: (b: Uint8Array) => new TextDecoder().decode(b), write: (s: string) => new TextEncoder().encode(s) }

/** Where a position in the original file ends up. Where something was removed, that is the start of what follows. */
export type Moved = (position: number) => number

/**
 * The bytes `from`–`to` replaced: by other bytes, by as many copies of one byte (a number), or by bytes of the same length
 * that hold positions and are written once all positions are known. No bytes remove the range.
 */
export interface Edit { from: number, to: number, data: Uint8Array | number | ((moved: Moved) => Uint8Array) }

export const GONE = new Uint8Array(0)
const lengthOf = (e: Edit) => e.data instanceof Uint8Array ? e.data.length : e.to - e.from

export function movedBy(edits: Edit[]): Moved {
  return p => edits.reduce((n, e) => e.from < p ? n + lengthOf(e) - (e.to - e.from) : n, p)
}

/** Applies the edits inside `b` and returns the part of it that is left; only a file that grows gets a buffer of its own. */
export function apply(b: Uint8Array, edits: Edit[]): Uint8Array {
  edits.sort((x, y) => x.from - y.from)
  let end = 0, shift = 0, grows = false
  for (const e of edits) {
    if (e.from < end || e.to < e.from || e.to > b.length) throw new RangeError('edits overlap')
    end = e.to
    shift += lengthOf(e) - (e.to - e.from)
    grows ||= shift > 0
  }
  const moved = movedBy(edits)
  const ready = edits.map(e => typeof e.data === 'function' ? { ...e, data: e.data(moved) } : e)
  const out = grows ? new Uint8Array(b.length + shift) : b
  let read = 0, write = 0
  const copy = (to: number) => {
    if (out !== b) out.set(b.subarray(read, to), write)
    else if (read !== write) b.copyWithin(write, read, to)
    write += to - read
  }
  for (const { from, to, data } of ready) {
    copy(from)
    if (typeof data === 'number') { out.fill(data, write, write + to - from); write += to - from }
    else { out.set(data as Uint8Array, write); write += (data as Uint8Array).length }
    read = to
  }
  copy(b.length)
  return write === b.length ? out : out.subarray(0, write)
}

// ---- ISO base media boxes (HEIC, AVIF, MP4, MOV) ----

export interface Box { type: string, start: number, body: number, end: number }

/** The box at `o`, null when there is no complete one before `stop`. */
export function boxAt(b: Uint8Array, o: number, stop: number): Box | null {
  if (o + 8 > stop) return null
  const v = viewOf(b)
  let size = v.getUint32(o), head = 8
  if (size === 1) { size = Number(v.getBigUint64(o + 8)); head = 16 } else if (size === 0) size = stop - o
  return size < head || o + size > stop ? null : { type: ascii(b, o + 4, 4), start: o, body: o + head, end: o + size }
}

/** The boxes that fill `from`–`to`; throws when they do not. */
export function boxesIn(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = []
  for (let o = from; o < to;) {
    const box = boxAt(b, o, to)
    if (!box) throw new RangeError('broken box')
    out.push(box)
    o = box.end
  }
  return out
}

/** Turns a box into empty space of the same size, so nothing after it moves. */
export const freed = (x: Box): Edit[] => [{ from: x.start + 4, to: x.start + 8, data: bytes('free') }, { from: x.body, to: x.end, data: 0 }]
