import type { ThumbWidth } from './model'

// The part of a picture an icon shows (spec: 2026-12-29-icon-from-library), written after its reference or address as a W3C
// media fragment: `upload:<id>.png#xywh=percent:<x>,<y>,<w>,<h>`. Shares of the picture, so that nobody needs its size.

export interface Cut { x: number, y: number, w: number, h: number }

const NUMBER = String.raw`(\d+(?:\.\d+)?)`
const PERCENT = new RegExp(`^percent:${NUMBER},${NUMBER},${NUMBER},${NUMBER}$`)
/** Both ends of a side are rounded, so together they may pass the edge by this much. */
const SLACK = 0.02

/** The part named after a reference or address; null when none is. One that makes no sense gives the whole picture, of which
    a square box shows the middle (`.icon-cut` in styles.css). */
export function cutOf(ref: string): Cut | null {
  const written = new URLSearchParams(ref.split('#')[1]).get('xywh')
  if (written === null) return null
  const [x, y, w, h] = PERCENT.exec(written)?.slice(1).map(Number) ?? []
  return w > 0 && h > 0 && x + w <= 100 + SLACK && y + h <= 100 + SLACK ? { x, y, w, h } : { x: 0, y: 0, w: 100, h: 100 }
}

const short = (n: number) => Math.round(n * 100) / 100
export const withCut = (ref: string, { x, y, w, h }: Cut) => `${ref.split('#')[0]}#xywh=percent:${[x, y, w, h].map(short).join()}`

/** The custom properties `.icon-cut > img` is placed by. */
export const cutVars = ({ x, y, w, h }: Cut) => ({ '--x': x, '--y': y, '--w': w, '--h': h })
export const cutStyle = (cut: Cut) => Object.entries(cutVars(cut)).map(([k, v]) => `${k}:${v}`).join(';')

/** The thumbnail for an icon `size` px wide on screen: sharp on a dense one, and no wider than that takes. */
export function cutThumb(size: number, cut: Cut | null): ThumbWidth {
  const width = size * 2 / ((cut?.w ?? 100) / 100)
  return width <= 320 ? 320 : width <= 800 ? 800 : 1600
}
