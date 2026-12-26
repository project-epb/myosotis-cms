import type { Face } from '@/shared/model'

// Finds drawn faces with an LBP cascade, the way OpenCV's detectMultiScale does (2-pixel steps below twice the size, 1 above,
// overlapping hits merged by groupRectangles). The numbers below are the ones it was checked with; the cascade itself is
// lbpcascade_animeface by nagadomi (MIT, see NOTICE.md), packed by scripts/face-model.ts.

/** A picture is scanned at this size (its longer side). */
export const SCAN = 600
/** Side of the smallest face looked for, which is also the cascade's own window. */
const WINDOW = 24
const SCALE_STEP = 1.05
/** Hits a place needs beyond this many to count as a face. */
const NEIGHBOURS = 3
/** How far apart, relative to their size, two hits may be and still mean the same face. */
const SAME = 0.2
/** OpenCV takes this off every stage's threshold. */
const SLACK = 1e-5
/** Words per rule: the cell, eight of patterns, two values. */
const RULE = 11

export interface Cascade { ints: Int32Array, floats: Float32Array, stages: { at: number, rules: number, threshold: number }[] }
type Box = { x: number, y: number, size: number }

export function readCascade(file: ArrayBuffer): Cascade {
  const words = file.slice(new Uint8Array(file).indexOf(0) + 1)
  const ints = new Int32Array(words), floats = new Float32Array(words)
  const stages: Cascade['stages'] = []
  for (let at = 1; stages.length < ints[0];) {
    stages.push({ at: at + 2, rules: ints[at], threshold: floats[at + 1] - SLACK })
    at += 2 + ints[at] * RULE
  }
  return { ints, floats, stages }
}

/** The largest face in a picture (RGBA, already at SCAN), as shares of its width and height; [] when there is none. */
export function findFace(cascade: Cascade, rgba: Uint8ClampedArray, width: number, height: number): Face {
  const box = findBoxes(cascade, evenGrey(rgba), width, height).reduce<Box | null>((a, b) => a && a.size >= b.size ? a : b, null)
  if (!box) return []
  // Merged boxes are averages and may stick out by a pixel. Moved, not cut: a face is square in pixels (see Face).
  const size = Math.min(box.size, width, height)
  const x = Math.max(0, Math.min(width - size, box.x)), y = Math.max(0, Math.min(height - size, box.y))
  return [x / width, y / height, size / width, size / height]
}

/** Luminance with its histogram spread over the whole range. */
function evenGrey(rgba: Uint8ClampedArray): Uint8Array {
  const n = rgba.length >> 2, grey = new Uint8Array(n), hist = new Uint32Array(256)
  for (let i = 0, p = 0; i < n; i++, p += 4) hist[grey[i] = (rgba[p] * 4899 + rgba[p + 1] * 9617 + rgba[p + 2] * 1868 + 8192) >> 14]++
  const first = hist.findIndex(c => c > 0)
  if (n === 0 || hist[first] === n) return grey
  const to = new Uint8Array(256), scale = 255 / (n - hist[first])
  for (let v = first + 1, sum = 0; v < 256; v++) to[v] = Math.round((sum += hist[v]) * scale)
  for (let i = 0; i < n; i++) grey[i] = to[grey[i]]
  return grey
}

export function findBoxes(cascade: Cascade, grey: Uint8Array, width: number, height: number): Box[] {
  const hits: Box[] = []
  for (let scale = 1; ; scale *= SCALE_STEP) {
    const w = Math.round(width / scale), h = Math.round(height / scale)
    if (Math.min(w, h) < WINDOW) break
    scan(cascade, sums(grey, width, height, w, h), w, h, scale, hits)
  }
  return merge(hits)
}

/** Running sums (one extra row and column of zeros) of the picture resized to w × h, bilinear. */
function sums(grey: Uint8Array, width: number, height: number, w: number, h: number): Int32Array {
  const out = new Int32Array((w + 1) * (h + 1)), left = new Int32Array(w), share = new Int32Array(w)
  const place = (i: number, from: number, to: number) => Math.max(0, Math.min(from - 1, (i + 0.5) * from / to - 0.5))
  for (let x = 0; x < w; x++) { const p = place(x, width, w); left[x] = Math.min(width - 2, Math.floor(p)); share[x] = Math.round((p - left[x]) * 256) }
  for (let y = 0; y < h; y++) {
    const p = place(y, height, h), top = Math.min(height - 2, Math.floor(p)), down = Math.round((p - top) * 256)
    const a = top * width, row = (y + 1) * (w + 1) + 1
    for (let x = 0, sum = 0; x < w; x++) {
      const i = a + left[x], s = share[x]
      const upper = grey[i] * (256 - s) + grey[i + 1] * s, lower = grey[i + width] * (256 - s) + grey[i + width + 1] * s
      sum += (upper * (256 - down) + lower * down + 32768) >> 16
      out[row + x] = out[row + x - w - 1] + sum
    }
  }
  return out
}

function scan({ ints, floats, stages }: Cascade, sum: Int32Array, w: number, h: number, scale: number, hits: Box[]) {
  const line = w + 1, step = scale >= 2 ? 1 : 2, size = Math.round(WINDOW * scale)
  const rules = stages.reduce((n, s) => n + s.rules, 0)
  // Each rule compares the eight cells around a middle one; `at` holds the corners of that 3 × 3 block, four rows of four.
  const at = new Int32Array(rules * 16)
  let k = 0
  for (const s of stages) for (let r = 0; r < s.rules; r++) {
    const c = ints[s.at + r * RULE], x = c & 255, y = c >> 8 & 255, cw = c >> 16 & 255, ch = c >> 24 & 255
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) at[k++] = (y + j * ch) * line + x + i * cw
  }
  for (let y = 0; y <= h - WINDOW; y += step) for (let x = 0; x <= w - WINDOW; x += step) {
    const o = y * line + x
    let passed = 0, c = 0
    for (; passed < stages.length; passed++) {
      const s = stages[passed]
      let total = 0
      for (let r = 0, rule = s.at; r < s.rules; r++, rule += RULE, c += 16) {
        const p0 = sum[o + at[c]], p1 = sum[o + at[c + 1]], p2 = sum[o + at[c + 2]], p3 = sum[o + at[c + 3]]
        const p4 = sum[o + at[c + 4]], p5 = sum[o + at[c + 5]], p6 = sum[o + at[c + 6]], p7 = sum[o + at[c + 7]]
        const p8 = sum[o + at[c + 8]], p9 = sum[o + at[c + 9]], p10 = sum[o + at[c + 10]], p11 = sum[o + at[c + 11]]
        const p12 = sum[o + at[c + 12]], p13 = sum[o + at[c + 13]], p14 = sum[o + at[c + 14]], p15 = sum[o + at[c + 15]]
        const mid = p5 - p6 - p9 + p10
        const word = (p0 - p1 - p4 + p5 >= mid ? 4 : 0) | (p1 - p2 - p5 + p6 >= mid ? 2 : 0) | (p2 - p3 - p6 + p7 >= mid ? 1 : 0)
        const bit = (p6 - p7 - p10 + p11 >= mid ? 16 : 0) | (p10 - p11 - p14 + p15 >= mid ? 8 : 0) | (p9 - p10 - p13 + p14 >= mid ? 4 : 0)
          | (p8 - p9 - p12 + p13 >= mid ? 2 : 0) | (p4 - p5 - p8 + p9 >= mid ? 1 : 0)
        total += floats[rule + (ints[rule + 1 + word] >> bit & 1 ? 9 : 10)]
      }
      if (total < s.threshold) break
    }
    if (passed === stages.length) hits.push({ x: Math.round(x * scale), y: Math.round(y * scale), size })
    // Failing at once, a place is not worth a second look right next to it.
    else if (passed === 0) x += step
  }
}

/** One box for each group of hits that agree, leaving out small groups inside better supported ones. */
function merge(hits: Box[]): Box[] {
  const parent = hits.map((_, i) => i)
  const root = (i: number): number => parent[i] === i ? i : parent[i] = root(parent[i])
  const near = (a: Box, b: Box) => {
    const d = SAME * Math.min(a.size, b.size)
    return Math.abs(a.x - b.x) <= d && Math.abs(a.y - b.y) <= d && Math.abs(a.x + a.size - b.x - b.size) <= d && Math.abs(a.y + a.size - b.y - b.size) <= d
  }
  for (let i = 0; i < hits.length; i++) for (let j = 0; j < i; j++) if (near(hits[i], hits[j])) parent[root(i)] = root(j)
  const groups = new Map<number, Box & { n: number }>()
  hits.forEach((b, i) => {
    const g = groups.get(root(i)) ?? { x: 0, y: 0, size: 0, n: 0 }
    groups.set(root(i), { x: g.x + b.x, y: g.y + b.y, size: g.size + b.size, n: g.n + 1 })
  })
  const strong = [...groups.values()].filter(g => g.n > NEIGHBOURS).map(g => ({ x: g.x / g.n, y: g.y / g.n, size: g.size / g.n, n: g.n }))
  return strong.filter(a => !strong.some(b => {
    const d = b.size * SAME
    return a !== b && a.x >= b.x - d && a.y >= b.y - d && a.x + a.size <= b.x + b.size + d && a.y + a.size <= b.y + b.size + d && b.n > Math.max(3, a.n)
  }))
}
