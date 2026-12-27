import { expect, test } from 'bun:test'
import { isSwipe } from '../src/client/ui/flow/wheel'

const turn = (deltaY: number, more = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, shiftKey: false, ...more })

test('two fingers on a trackpad move by whole or half pixels, at any page zoom', () => {
  for (const ratio of [1, 2, 2.2, 1.5]) for (const px of [1, 3, 47]) expect(isSwipe(turn(px * Math.ceil(ratio) / ratio), ratio)).toBe(true)
  expect(isSwipe(turn(2.5), 1)).toBe(true)
  expect(isSwipe(turn(0, { deltaX: 5.3 }), 1)).toBe(true)
  expect(isSwipe(turn(40, { wheelDeltaY: -120 }), 2)).toBe(true)
})

test('a mouse wheel on a Mac does not', () => {
  for (const ratio of [1, 2, 2.2]) for (const notch of [4.000244140625, -128.0078125]) expect(isSwipe(turn(notch), ratio)).toBe(false)
  expect(isSwipe(turn(4.000244140625 / 1.1), 2.2)).toBe(false)
  expect(isSwipe(turn(57, { wheelDeltaY: -240 }), 2)).toBe(false)
  expect(isSwipe(turn(3, { deltaMode: 1 }), 2)).toBe(false)
  expect(isSwipe(turn(0, { deltaX: 4.000244140625, shiftKey: true }), 2)).toBe(false)
})
