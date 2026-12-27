type Turn = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'> & { wheelDeltaY?: number }

/**
 * Whether two fingers on a Mac's trackpad (or a Magic Mouse) made this event. Browsers report them and a mouse wheel
 * alike, but only the fingers move by whole or half pixels: a notch of a wheel is 4.000244140625 pixels, and a faster
 * turn a multiple of that (MapLibre tells them apart by the same number). `ratio` is the device pixel ratio, which
 * undoes the page's own zoom. A mouse smoothed by software such as Mos cannot be told from fingers; hence the setting.
 */
export function isSwipe(e: Turn, ratio: number): boolean {
  // Read before the distances: Firefox reports a wheel in lines only to those who ask for the unit first.
  if (e.deltaMode !== 0) return false
  // Shift turns a wheel sideways; without it only fingers go sideways.
  if (e.deltaX && !e.shiftKey) return true
  // Chromium also counts a wheel's notches here, 120 each; for fingers it is the distance times three.
  const notches = e.wheelDeltaY ?? 0
  if (notches && notches % 120 === 0 && Math.abs(notches + 3 * e.deltaY) > 1.5) return false
  const halves = (e.deltaY || e.deltaX) * ratio * 2
  return Math.abs(halves - Math.round(halves)) < 1e-4
}
