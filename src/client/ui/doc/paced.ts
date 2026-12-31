import { useLayoutEffect, useRef, useState } from 'react'

/** After a pause this long what is written shows at once; while writing goes on it shows this often. */
const OFTEN = 300
/** Writing has stopped, for now. */
const STOPPED = 120

/** `text`, but in batches while it is being written: to draw a body takes longer than a key should (some 50ms). */
export function usePaced(text: string) {
  const [shown, setShown] = useState(text), times = useRef({ written: 0, drawn: 0 })
  useLayoutEffect(() => {
    if (text === shown) return
    const t = times.current, now = performance.now(), show = () => { t.drawn = performance.now(); setShown(text) }
    const wait = now - t.written > OFTEN ? 0 : Math.min(STOPPED, t.drawn + OFTEN - now)
    t.written = now
    if (wait <= 0) return show()
    const timer = setTimeout(show, wait)
    return () => clearTimeout(timer)
  }, [text]) // eslint-disable-line react-hooks/exhaustive-deps -- what is shown changes only here
  return shown
}
