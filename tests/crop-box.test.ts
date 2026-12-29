import { expect, test } from 'bun:test'
import { MAX_ZOOM, boxOfCut, cutOfBox, firstBox, isWhole, moveBox, zoomOf } from '../src/client/cropBox'

const tall = { width: 1000, height: 3000 }, wide = { width: 3000, height: 1000 }, square = { width: 600, height: 600 }
const middle = { x: 0.5, y: 0.5 }

test('starts as the largest square in the middle, or closer around the face', () => {
  expect(firstBox(tall, null)).toEqual({ x: 0, y: 1000, side: 1000 })
  expect(firstBox(wide, [])).toEqual({ x: 1000, y: 0, side: 1000 })
  // A face whose middle is at 900 of 3000, then one too near the top to be in the middle.
  expect(firstBox(tall, [0.4, 0.25, 0.3, 0.1])).toEqual({ x: 250, y: 600, side: 600 })
  expect(firstBox(tall, [0.4, 0.01, 0.3, 0.1])).toEqual({ x: 250, y: 0, side: 600 })
  // One that fills the picture.
  expect(firstBox(square, [0.1, 0.1, 0.8, 0.8])).toEqual({ x: 0, y: 0, side: 600 })
})

test('dragged, the picture follows the pointer and stops at its edges', () => {
  const box = { x: 200, y: 1000, side: 500 }
  // Half a frame to the right and down shows what is to the left and above.
  expect(moveBox(box, { x: 0.2, y: 0.2 }, { x: 0.5, y: 0.7 }, 1, tall)).toEqual({ x: 50, y: 750, side: 500 })
  expect(moveBox(box, middle, { x: 9, y: 9 }, 1, tall)).toEqual({ x: 0, y: 0, side: 500 })
  expect(moveBox(box, middle, { x: -9, y: -9 }, 1, tall)).toEqual({ x: 500, y: 2500, side: 500 })
})

test('zoomed, what is under the pointer stays there', () => {
  const box = { x: 200, y: 1000, side: 400 }
  expect(moveBox(box, { x: 0.25, y: 0.75 }, { x: 0.25, y: 0.75 }, 2, tall)).toEqual({ x: 250, y: 1150, side: 200 })
  // Two fingers that spread and move at once.
  expect(moveBox(box, middle, { x: 0.25, y: 0.5 }, 2, tall)).toEqual({ x: 350, y: 1100, side: 200 })
})

test('never zooms out past the shorter side, nor in past the limit', () => {
  const start = firstBox(tall, null)
  expect(moveBox(start, middle, middle, 0.1, tall)).toEqual(start)
  const close = moveBox(start, middle, middle, 1000, tall)
  expect(zoomOf(close, tall)).toBe(MAX_ZOOM)
  expect(close.x + close.side / 2).toBe(500)
  // Zooming out next to an edge moves the box inside.
  expect(moveBox({ x: 900, y: 2900, side: 100 }, middle, middle, 0.2, tall)).toEqual({ x: 500, y: 2500, side: 500 })
})

test('only a square picture that is not zoomed is used whole', () => {
  const box = firstBox(square, null)
  expect(isWhole(box, square)).toBe(true)
  expect(isWhole(moveBox(moveBox(box, middle, middle, 3, square), middle, middle, 1 / 9, square), square)).toBe(true)
  expect(isWhole(moveBox(box, middle, middle, 1.1, square), square)).toBe(false)
  expect(isWhole(firstBox(tall, null), tall)).toBe(false)
})

test('a stored part opens as the box that was chosen', () => {
  const box = { x: 250, y: 600, side: 600 }
  expect(cutOfBox(box, tall)).toEqual({ x: 25, y: 20, w: 60, h: 20 })
  expect(boxOfCut(cutOfBox(box, tall), tall)).toEqual(box)
  // Written by hand and not square, or the whole after a part that could not be read: the middle, as it is shown.
  expect(boxOfCut({ x: 0, y: 0, w: 100, h: 100 }, tall)).toEqual({ x: 0, y: 1000, side: 1000 })
  expect(boxOfCut({ x: 50, y: 0, w: 50, h: 50 }, tall)).toEqual({ x: 500, y: 500, side: 500 })
})
