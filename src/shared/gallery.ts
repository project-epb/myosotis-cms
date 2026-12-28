// What a gallery and a sized picture say, and where a gallery's pictures go (spec: 2026-12-26-image-layout). Rows and
// columns are worked out here, from the pictures' proportions, and written as percentages: the page needs no script.

export const GALLERY_MODES = ['packed', 'waterfall', 'traditional', 'slideshow', 'strip'] as const
export type GalleryMode = typeof GALLERY_MODES[number]
export const GALLERY_HEIGHT = 220
/** Seconds, for `autoplay` without a number. */
export const AUTOPLAY = 4

export interface GallerySettings { mode: GalleryMode, height: number, /** null: as many as fit. */ perrow: number | null, /** `slideshow`: seconds a picture stays; null: it does not turn by itself. */ autoplay: number | null, caption: string }
type Attrs = Record<string, string | null | undefined>

const whole = (value: string | null | undefined, min: number, max: number) => {
  const n = /^\s*(\d+)\s*(?:px)?\s*$/i.exec(value ?? '')?.[1]
  return n && Number(n) > 0 ? Math.min(max, Math.max(min, Number(n))) : null
}

export function gallerySettings(attrs: Attrs): GallerySettings {
  const mode = attrs.mode?.trim().toLowerCase()
  return {
    mode: mode === 'masonry' ? 'waterfall' : GALLERY_MODES.find(m => m === mode) ?? 'packed',
    height: whole(attrs.height ?? attrs.heights, 60, 800) ?? GALLERY_HEIGHT,
    perrow: whole(attrs.perrow, 1, 8),
    autoplay: 'autoplay' in attrs && /^\s*(?:true)?\s*$/i.test(attrs.autoplay ?? '') ? AUTOPLAY : whole(attrs.autoplay, 1, 60),
    caption: attrs.caption?.trim() ?? '',
  }
}

// ---- one picture's size and position ----

export type ImageAlign = 'left' | 'center' | 'right'
/** `width` as written back: `40%` or `300`; null when it is not limited. */
export interface ImageSettings { width: string | null, align: ImageAlign }

/** A width as it is written back; null when it is not one. */
export function imageWidth(value: string | null | undefined): string | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(%|px)?\s*$/i.exec(value ?? '')
  const n = Number(m?.[1])
  if (!m || !(n > 0)) return null
  return m[2] === '%' ? `${Math.min(100, Math.max(1, n))}%` : String(Math.min(4000, Math.max(16, Math.round(n))))
}

export const imageSettings = (attrs: Attrs): ImageSettings => {
  const align = attrs.align?.trim().toLowerCase()
  return { width: imageWidth(attrs.width), align: align === 'left' || align === 'right' ? align : 'center' }
}

export const formatImageSettings = ({ width, align }: ImageSettings) => {
  const parts = [...(width ? [`width=${width}`] : []), ...(align === 'center' ? [] : [`align=${align}`])]
  return parts.length ? `{${parts.join(' ')}}` : ''
}

const VALUE = String.raw`(?:"[^"{}\n]*"|'[^'{}\n]*'|[^\s"'{}=]+)`
const ATTRS_RE = new RegExp(String.raw`\{[ \t]*(?:width|align)=${VALUE}(?:[ \t]+(?:width|align)=${VALUE})*[ \t]*\}`, 'y')
const ATTR_RE = new RegExp(`(width|align)=(${VALUE})`, 'g')

/** `{width=… align=…}` written at `at`, right after a picture; null for anything else in braces, which is text. */
export function imageAttrsAt(source: string, at: number): { raw: string, attributes: Record<string, string> } | null {
  ATTRS_RE.lastIndex = at
  const raw = ATTRS_RE.exec(source)?.[0]
  if (!raw) return null
  return { raw, attributes: Object.fromEntries([...raw.matchAll(ATTR_RE)].map(m => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')])) }
}

// ---- where the pictures go ----

/** The width a row height in pixels is meant for; the column of a body is about this wide. */
const BODY = 720
const GAP = 8
/** A last row this close to full counts as any other when the rows are chosen. */
const NEARLY = 1.2
/**
 * A last row is filled when that makes it no more than this much higher: three upright pictures or two squares are, two
 * upright ones would be 500 px high. Not for choosing the rows: that would put six upright pictures in one row of small ones.
 */
const FILLED = 1.7
/** Limits on the shape a picture takes room for: a strip would be a hair high, or blow up its row. */
const PACKED = [0.4, 3], TALL = [0.2, 5]

export interface Picture { width: number, height: number }
/** A picture's place as numbers for shared/images.css, wide and narrow (`n…`), and about how wide it shows. */
export interface Place {
  vars: Record<string, number>
  /** Shown whole inside a box of another shape: its size is unknown, or its shape is out of bounds. */
  loose: boolean
  /** Pixels on a wide screen, and the share of a narrow one. */
  sizes: [wide: number, narrow: number]
}

const round = (n: number) => Math.floor(n * 1e4) / 1e4
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const clamp = (n: number, [min, max]: number[]) => Math.min(max, Math.max(min, n))

/** How many of the pictures each row takes, so that rows come out as near to `height` as the shapes allow. */
function rowsOf(ratios: number[], height: number): number[] {
  // best[i]: the least cost of laying out the pictures from i on, and how many its first row takes.
  const best: { cost: number, take: number }[] = []
  best[ratios.length] = { cost: 0, take: 0 }
  for (let i = ratios.length - 1; i >= 0; i--) {
    let pick = { cost: Infinity, take: 1 }
    for (let take = 1; i + take <= ratios.length; take++) {
      const grown = (BODY - (take - 1) * GAP) / sum(ratios.slice(i, i + take)) / height
      const last = i + take === ratios.length
      const own = last && grown > NEARLY ? 0.1 * (1 - 1 / grown) : Math.log(grown) ** 2
      const cost = own + best[i + take].cost
      if (cost < pick.cost) pick = { cost, take }
      if (grown < 0.4) break
    }
    best[i] = pick
  }
  const rows: number[] = []
  for (let i = 0; i < ratios.length; i += rows.at(-1)!) rows.push(best[i].take)
  return rows
}

/** Rows of exactly `perrow`, each filling the width. A shorter last one is as high as the row before it. */
function evenRows(ratios: number[], perrow: number) {
  const out: Record<string, number>[] = []
  let above = 0
  for (let i = 0; i < ratios.length; i += perrow) {
    const row = ratios.slice(i, i + perrow), own = sum(row)
    // What the shapes of a whole row would add up to: with no row above, as if the missing pictures were like these.
    const total = row.length === perrow ? own : above || own * perrow / row.length
    // Wide pictures under upright ones: as high as those they would not fit.
    for (const r of row) out.push(own < total ? { w: round(r / total * 100), g: perrow - 1 } : { w: round(r / own * 100), g: row.length - 1 })
    above = own
  }
  return out
}

function packed(ratios: number[], height: number, perrow: number | null) {
  const out: Record<string, number>[] = perrow ? evenRows(ratios, perrow) : []
  let i = 0
  for (const take of perrow ? [] : rowsOf(ratios, height)) {
    const row = ratios.slice(i, i + take), total = sum(row)
    const full = (BODY - (take - 1) * GAP) / total / height <= FILLED
    // `w` is the share of the row left after `g` gaps.
    for (const r of row) out.push(full ? { w: round(r / total * 100), g: take - 1 } : { w: round(r * height / BODY * 100), g: 0 })
    i += take
  }
  ratios.forEach((r, k) => {
    const other = ratios[k ^ 1]
    if (perrow === 1) { Object.assign(out[k], { nw: 100, ng: 0 }); return }
    // Alone in the last row: about as wide as half of a pair.
    Object.assign(out[k], other ? { nw: round(r / (r + other) * 100), ng: 1 } : { nw: round(Math.min(1, r / 1.8) * 100), ng: 0 })
  })
  return out
}

/** A body's width on a phone, and how high a strip is there, of what it is on a wide screen. */
const PHONE = 350, LOWER = 0.73

/**
 * One row that scrolls sideways, `height` high give or take an eighth: chosen so that the edge of `room` cuts a picture
 * near its middle, which says that there is more, or so that all of them fit.
 */
function stripRow(ratios: number[], height: number, room: number) {
  /** How far from a picture's middle the edge is, in shares of the picture, and how many gaps are before the edge. */
  const edge = (h: number) => {
    let left = 0
    for (const [i, r] of ratios.entries()) {
      if (left + r * h > room) return { h, off: Math.abs((room - left) / (r * h) - 0.5), gaps: i }
      left += r * h + GAP
    }
    return { h, off: 0, gaps: Math.max(0, ratios.length - 1) }
  }
  // A picture is seen whole, and something of the next; a panorama is not, or it would make the others tiny.
  const top = Math.min(height, ratios.length === 1 ? room / ratios[0] : 0.85 * room / Math.min(2, Math.max(...ratios)))
  let best = edge(top)
  for (let by = 1; by <= 12 && best.off > 0.15; by++) {
    for (const h of [top * (1 - by / 100), top * (1 + by / 100)]) { const e = edge(h); if (e.off < best.off) best = e }
  }
  // Shares of what those gaps leave: the edge cuts at the same place whatever the width.
  return ratios.map(r => ({ w: round(r * best.h / (room - best.gaps * GAP) * 100), g: best.gaps }))
}

function strip(ratios: number[], height: number): Record<string, number>[] {
  const low = stripRow(ratios, height * LOWER, PHONE)
  return stripRow(ratios, height, BODY).map((v, i) => ({ ...v, nw: low[i].w, ng: low[i].g }))
}

/** Each picture goes to the column that is shortest so far, so that reading goes from left to right. */
function columns(ratios: number[], count: number, prefix: string) {
  const cols = Array.from({ length: count }, () => ({ height: 0, o: 0, k: 0 }))
  const px = BODY / count
  return ratios.map(r => {
    const col = cols.reduce((a, b) => b.height < a.height - 1 ? b : a)
    const place = { c: cols.indexOf(col) + 1, o: round(col.o), k: col.k }
    col.o += 100 / r
    col.k++
    col.height = col.o / 100 * px + col.k * GAP
    return Object.fromEntries(Object.entries(place).map(([k, v]) => [prefix + k, v]))
  })
}

export function galleryPlaces(settings: GallerySettings, pictures: (Picture | null)[]): { places: Place[], vars: Record<string, number> } {
  const { mode } = settings, perrow = mode === 'strip' ? null : settings.perrow
  const rows = mode === 'packed' || mode === 'strip'
  const known = pictures.map(p => p && p.width > 0 && p.height > 0 ? p : null)
  // Alone in its row, a picture's shape disturbs no other.
  const bounds = rows && perrow !== 1 ? PACKED : TALL
  const own = known.map(p => p ? p.width / p.height : 1), ratios = own.map(r => clamp(r, bounds))
  const cols = perrow ?? 3, narrow = perrow === 1 ? 1 : 2
  const height = rows && known.length === 1 && known[0] ? Math.min(settings.height, known[0].height) : settings.height
  const small = mode === 'waterfall' ? columns(ratios, narrow, 'n') : []
  const alone = known.length === 1 || perrow === 1
  const vars: Record<string, number>[] = rows
    ? (mode === 'strip' ? strip(ratios, height) : packed(ratios, height, perrow)).map((v, i) => { const p = alone && known[i]; return p ? { ...v, max: p.width } : v })
    : mode === 'waterfall' ? columns(ratios, cols, '').map((v, i) => ({ ...v, ...small[i] }))
    : known.map((p): Record<string, number> => p ? { max: p.width } : {})
  return {
    places: vars.map((v, i) => ({
      vars: { r: round(ratios[i]), ...v }, loose: !known[i] || own[i] !== ratios[i],
      sizes: rows ? [v.w / 100 * BODY, v.nw]
        : mode === 'waterfall' ? [BODY / cols, 100 / narrow]
        : mode === 'traditional' ? [Math.min(height * ratios[i], BODY / (perrow ?? 1)), 100 / narrow]
        : [BODY, 100],
    })),
    vars: mode === 'waterfall' ? { cols, ncols: narrow } : mode === 'traditional' ? { h: height, ...(perrow ? { cols: perrow } : {}), ncols: narrow }
      : mode === 'slideshow' && ratios.length ? { least: round(Math.min(...ratios)), ...(settings.autoplay ? { auto: settings.autoplay } : {}) } : {},
  }
}
