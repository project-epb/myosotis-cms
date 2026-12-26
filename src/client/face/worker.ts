import { SCAN, findFace, readCascade, type Cascade } from './detect'
import type { Answer, Question } from '../faces'

// Looks for a face in one picture at a time, away from the page's thread.

/** Pictures are first brought to this width, that of the smallest thumbnail, so a file and its thumbnail give the same answer. */
const WIDTH = 320

let cascade: Promise<Cascade> | null = null
const loadCascade = () => cascade ??= fetch(new URL('./lbpcascade_animeface.bin', import.meta.url))
  .then(async r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return readCascade(await r.arrayBuffer()) })
  .catch(e => { cascade = null; throw e })

async function read(url: string): Promise<Blob | null> {
  const r = await fetch(url)
  if (r.ok) return r.blob()
  // Gone for good: nothing to look at. Anything else may work another time.
  if (r.status === 404) return null
  throw new Error(`HTTP ${r.status}`)
}

async function look(source: Blob | string): Promise<Answer['face']> {
  const blob = typeof source === 'string' ? await read(source) : source
  const whole = blob && await createImageBitmap(blob).catch(() => null)
  if (!whole) return null
  const small = whole.width > WIDTH
    ? await createImageBitmap(whole, { resizeWidth: WIDTH, resizeHeight: Math.max(1, Math.round(whole.height * WIDTH / whole.width)), resizeQuality: 'high' })
    : whole
  const scale = SCAN / Math.max(small.width, small.height)
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(small.width * scale)), Math.max(1, Math.round(small.height * scale)))
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  // See-through drawings are lines on nothing; black behind them would hide the lines.
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.imageSmoothingQuality = 'high'
  g.drawImage(small, 0, 0, canvas.width, canvas.height)
  whole.close()
  small.close()
  return findFace(await loadCascade(), g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
}

let last: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent<Question>) => {
  const { n, source } = e.data
  last = last.then(() => look(source)).then(face => self.postMessage({ n, face } satisfies Answer), () => self.postMessage({ n, failed: true } satisfies Answer))
}
