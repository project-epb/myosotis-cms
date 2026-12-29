import type { Face } from '@/shared/model'

// Framing a face by hand (spec: 2026-12-26-image-viewer, decision 15). In the picture's pixels, as it is shown, so that the
// box is a square: cropPosition relies on that.

export interface Point { x: number, y: number }
export interface Box extends Point { side: number }
export interface Size { width: number, height: number }

const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v))

/** The square from a corner that stays towards the pointer, at least `min` long, cut short by the picture's edges. */
export function boxTo(corner: Point, to: Point, { width, height }: Size, min: number): Box {
  const x = clamp(corner.x, width), y = clamp(corner.y, height), left = to.x < x, up = to.y < y
  const side = Math.min(Math.max(min, Math.abs(to.x - x), Math.abs(to.y - y)), left ? x : width - x, up ? y : height - y)
  return { x: left ? x - side : x, y: up ? y - side : y, side }
}

/** The box moved, as far as the picture reaches. */
export const boxAt = ({ side }: Box, to: Point, { width, height }: Size): Box => ({ x: clamp(to.x, width - side), y: clamp(to.y, height - side), side })

export const boxOf = (face: Face, { width, height }: Size): Box | null => face.length ? { x: face[0] * width, y: face[1] * height, side: face[2] * width } : null
export const faceOf = ({ x, y, side }: Box, { width, height }: Size): Face => [x / width, y / height, side / width, side / height]
