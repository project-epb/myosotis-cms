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

export const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)
/** Events closer together than this are one movement, the glide after a swipe included. */
const PAUSE = 300
/** A slow turn of a wheel on a Mac reports about 4 pixels, too little to zoom by. */
const LEAST = 50

/**
 * What a turn of the wheel asks for: to zoom by a factor, or to move, as the reader set. Unless they chose, a mouse wheel
 * zooms and two fingers on a Mac's trackpad move. A pinch arrives as a wheel with Ctrl held.
 */
export function wheelReader() {
  let last = -Infinity, swipe = false
  return (e: WheelEvent, mode: string): { factor: number } | { dx: number, dy: number } => {
    const line = e.deltaMode === 1 ? 20 : 1, dx = e.deltaX * line, dy = e.deltaY * line
    // The few pixels of a pinch count for more; the notch of a wheel turned with Ctrl held must not jump.
    if (e.ctrlKey) return { factor: 2 ** (-0.02 * Math.min(Math.max(dy, -25), 25)) }
    if (e.timeStamp - last > PAUSE) swipe = MAC && isSwipe(e, devicePixelRatio)
    last = e.timeStamp
    if (!e.metaKey && (mode === 'move' || (mode === 'auto' && swipe))) {
      // On a Mac the system itself turns the wheel sideways while Shift is held.
      const side = e.shiftKey && !dx
      return { dx: side ? -dy : -dx, dy: side ? 0 : -dy }
    }
    const d = dy || dx
    return { factor: 2 ** (-0.002 * (MAC && !swipe ? Math.sign(d) * Math.max(Math.abs(d), LEAST) : d)) }
  }
}
