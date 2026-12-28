import { expect, test } from 'bun:test'
import { boxAt, boxOf, boxTo, faceOf } from '../src/client/faceBox'
import { isFace } from '../src/shared/model'

const tall = { width: 1000, height: 3000 }

test('a box follows the pointer in every direction, square and inside the picture', () => {
  expect(boxTo({ x: 500, y: 500 }, { x: 600, y: 520 }, tall, 10)).toEqual({ x: 500, y: 500, side: 100 })
  expect(boxTo({ x: 500, y: 500 }, { x: 400, y: 300 }, tall, 10)).toEqual({ x: 300, y: 300, side: 200 })
  // Cut short by the nearest edge, not squeezed.
  expect(boxTo({ x: 900, y: 500 }, { x: 5000, y: 900 }, tall, 10)).toEqual({ x: 900, y: 500, side: 100 })
  expect(boxTo({ x: 500, y: 50 }, { x: 400, y: -400 }, tall, 10)).toEqual({ x: 450, y: 0, side: 50 })
  expect(boxTo({ x: 500, y: 500 }, { x: 501, y: 501 }, tall, 40)).toEqual({ x: 500, y: 500, side: 40 })
})

test('a box moved past an edge stops there with its size', () => {
  expect(boxAt({ x: 0, y: 0, side: 200 }, { x: 950, y: -30 }, tall)).toEqual({ x: 800, y: 0, side: 200 })
})

test('as a face it is a square in pixels, and comes back the same', () => {
  const box = { x: 100, y: 600, side: 300 }, face = faceOf(box, tall)
  expect(face).toEqual([0.1, 0.2, 0.3, 0.1])
  expect(boxOf(face, tall)).toEqual(box)
  expect(isFace(faceOf(boxTo({ x: 0, y: 0 }, { x: 9999, y: 9999 }, tall, 1), tall))).toBe(true)
})
