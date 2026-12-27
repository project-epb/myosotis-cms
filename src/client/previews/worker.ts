import { answering } from '../worker'
import type { Drawn, Picture } from './index'

// Makes smaller copies of one picture at a time, away from the page's thread (spec: 2026-12-28-client-thumbs).

/** As the server's own thumbnails are. */
const WEBP_QUALITY = 0.85
/** On Safari's scale, the only browser to come to it: about 90 on libjpeg's, which looks as good as the webp. */
const JPEG_QUALITY = 0.7

function drawn(source: ImageBitmap | OffscreenCanvas, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, width, height)
  return canvas
}

/** Never less than half at once: WebKit only samples the pixels it needs, whatever the smoothing, and fine lines turn into moiré. */
function shrunk(source: ImageBitmap | OffscreenCanvas, width: number, height: number) {
  let from = source
  while (from.width > 2 * width) from = drawn(from, Math.ceil(from.width / 2), Math.max(1, Math.ceil(from.height / 2)))
  return drawn(from, width, height)
}

function opaque(canvas: OffscreenCanvas) {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false
  return true
}

/** Null when this browser has no small format for the picture. */
async function encoded(canvas: OffscreenCanvas): Promise<Blob | null> {
  const webp = await canvas.convertToBlob({ type: 'image/webp', quality: WEBP_QUALITY })
  // Safari writes no webp and answers with a PNG instead of an error.
  if (webp.type === 'image/webp') return webp
  return opaque(canvas) ? canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY }) : null
}

answering<Picture, Drawn[]>(async ({ source, widths }) => {
  let from: ImageBitmap | OffscreenCanvas = source instanceof Blob ? await createImageBitmap(source) : source
  const { width, height } = from, out: Drawn[] = []
  // Each from the one before, the widest first.
  for (const w of [...widths].sort((a, b) => b - a)) {
    // A thumbnail as wide as the picture is of no use; a small video's cover is its frame as it is.
    if (source instanceof Blob ? w >= width : w > width) continue
    const canvas = shrunk(from, w, Math.max(1, Math.round(height * w / width)))
    if ('close' in from) from.close()
    from = canvas
    const blob = await encoded(canvas)
    if (blob) out.push({ w, blob })
  }
  return out
})
