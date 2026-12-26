// What a gallery and a sized picture say, and where a gallery's pictures go (spec: 2026-12-26-image-layout). Rows and
// columns are worked out here, from the pictures' proportions, and written as percentages: the page needs no script.

export const GALLERY_MODES = ['packed', 'waterfall', 'traditional', 'slideshow'] as const
export type GalleryMode = typeof GALLERY_MODES[number]
export const GALLERY_HEIGHT = 220

export interface GallerySettings { mode: GalleryMode, height: number, /** null: as many as fit. */ perrow: number | null, caption: string }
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
/** A last row this close to full is filled. */
const NEARLY = 1.2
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
    const full = (BODY - (take - 1) * GAP) / total / height <= NEARLY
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

// A caption's place has to be known before its height is: its lines are counted from its characters and the ones past
// that are cut (images.css). Both in ems of the caption; the least a column holds while it has this many columns.
const LINE = { wide: 40, narrow: 21 }
const ems = (text: string) => sum([...text].map(c => /[\u2E80-\uFFEF]|\p{Extended_Pictographic}/u.test(c) ? 1 : 0.58))
/** Room above a caption's first line and below its last, in lines. */
const PAD = 0.4

/** Each picture goes to the column that is shortest so far, so that reading goes from left to right. */
function columns(ratios: number[], captions: string[], count: number, line: number, prefix: string) {
  const cols = Array.from({ length: count }, () => ({ height: 0, o: 0, k: 0, l: 0 }))
  const px = BODY / count
  return ratios.map((r, i) => {
    const col = cols.reduce((a, b) => b.height < a.height - 1 ? b : a)
    const lines = captions[i] ? Math.ceil(ems(captions[i]) / (line / count)) : 0
    const place = { c: cols.indexOf(col) + 1, o: round(col.o), k: col.k, l: round(col.l), ...(lines ? { cl: lines } : {}) }
    col.o += 100 / r
    col.k++
    if (lines) col.l += lines + PAD
    col.height = col.o / 100 * px + col.k * GAP + col.l * 20
    return Object.fromEntries(Object.entries(place).map(([k, v]) => [prefix + k, v]))
  })
}

export function galleryPlaces(settings: GallerySettings, pictures: (Picture | null)[], captions: string[]): { places: Place[], vars: Record<string, number> } {
  const { mode, perrow } = settings
  const known = pictures.map(p => p && p.width > 0 && p.height > 0 ? p : null)
  // Alone in its row, a picture's shape disturbs no other.
  const bounds = mode === 'packed' && perrow !== 1 ? PACKED : TALL
  const own = known.map(p => p ? p.width / p.height : 1), ratios = own.map(r => clamp(r, bounds))
  const cols = perrow ?? 3, narrow = perrow === 1 ? 1 : 2
  const height = mode === 'packed' && known.length === 1 && known[0] ? Math.min(settings.height, known[0].height) : settings.height
  const small = mode === 'waterfall' ? columns(ratios, captions, narrow, LINE.narrow, 'n') : []
  const alone = known.length === 1 || perrow === 1
  const vars: Record<string, number>[] = mode === 'packed' ? packed(ratios, height, perrow).map((v, i) => { const p = alone && known[i]; return p ? { ...v, max: p.width } : v })
    : mode === 'waterfall' ? columns(ratios, captions, cols, LINE.wide, '').map((v, i) => ({ ...v, ...small[i] }))
    : known.map((p): Record<string, number> => p ? { max: p.width } : {})
  return {
    places: vars.map((v, i) => ({
      vars: { r: round(ratios[i]), ...v }, loose: !known[i] || own[i] !== ratios[i],
      sizes: mode === 'packed' ? [v.w / 100 * BODY, v.nw]
        : mode === 'waterfall' ? [BODY / cols, 100 / narrow]
        : mode === 'traditional' ? [Math.min(height * ratios[i], BODY / (perrow ?? 1)), 100 / narrow]
        : [BODY, 100],
    })),
    vars: mode === 'waterfall' ? { cols, ncols: narrow } : mode === 'traditional' ? { h: height, ...(perrow ? { cols: perrow } : {}), ncols: narrow }
      : mode === 'slideshow' && ratios.length ? { least: round(Math.min(...ratios)) } : {},
  }
}
