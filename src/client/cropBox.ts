import type { Cut } from '@/shared/icon-cut'
import type { Face } from '@/shared/model'
import { boxAt, type Box, type Point, type Size } from './faceBox'

// Choosing the square part of a picture that an icon shows (spec: 2026-12-29-icon-from-library). The box is the part of the picture inside a
// frame that stays where it is, in the picture's pixels. Points are in shares of the frame, whatever its size on screen.

export const MAX_ZOOM = 8

const shorter = ({ width, height }: Size) => Math.min(width, height)

/** How many times as wide as the face the first box is: an icon is small, and the head has to fill it. */
const AROUND_FACE = 2

/** A square with the head in it if a face is known, else the largest, in the middle. */
export function firstBox(size: Size, face: Face | null): Box {
  const [x, y, w, h] = face?.length ? face : [0, 0, 1, 1], most = shorter(size)
  const side = face?.length ? Math.min(most, Math.max(most / MAX_ZOOM, w * size.width * AROUND_FACE)) : most
  return boxAt({ x: 0, y: 0, side }, { x: (x + w / 2) * size.width - side / 2, y: (y + h / 2) * size.height - side / 2 }, size)
}

export const zoomOf = ({ side }: Box, size: Size) => shorter(size) / side

/** The box once what was at `from` is brought to `to` and the picture is `zoom` times as large, as far as its edges allow. */
export function moveBox(box: Box, from: Point, to: Point, zoom: number, size: Size): Box {
  const most = shorter(size), side = Math.min(most, Math.max(most / MAX_ZOOM, box.side / zoom))
  return boxAt({ ...box, side }, { x: box.x + from.x * box.side - to.x * side, y: box.y + from.y * box.side - to.y * side }, size)
}

export const isWhole = ({ side }: Box, { width, height }: Size) => side === width && side === height

/** The box as the part of the picture to store. */
export const cutOfBox = ({ x, y, side }: Box, { width, height }: Size): Cut => ({ x: x / width * 100, y: y / height * 100, w: side / width * 100, h: side / height * 100 })

/** The square that a stored part shows: the middle of one that is not square itself. */
export function boxOfCut({ x, y, w, h }: Cut, size: Size): Box {
  const width = w / 100 * size.width, height = h / 100 * size.height, side = Math.min(width, height)
  return boxAt({ x: 0, y: 0, side }, { x: x / 100 * size.width + (width - side) / 2, y: y / 100 * size.height + (height - side) / 2 }, size)
}
