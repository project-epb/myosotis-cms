import { THUMB_WIDTHS, posterSize } from '@/shared/model'
import { asking } from '../worker'

// Thumbnails of pictures and covers of videos, made here to spare the server's monthly allowance of image transformations
// (spec: 2026-12-28-client-thumbs).

/** Asks for copies this wide; those wider than the picture are left out. */
export interface Picture { source: Blob | ImageBitmap, widths: number[] }
export interface Drawn { w: number, blob: Blob }
export interface Poster { blob: Blob, width: number, height: number }

const draw = asking<Picture, Drawn[]>(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))

const within = <T>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, fail) => setTimeout(() => fail(new Error('timed out')), ms))])

/** Pictures whose size the server can read, to check a thumbnail against; it makes those of the others (HEIC, TIFF) itself. */
const DRAWABLE = /^image\/(jpeg|png|webp)$/

/** A canvas would keep only the first frame; the server's thumbnails move. */
async function moves(file: Blob) {
  const b = new Uint8Array(await file.slice(0, 21).arrayBuffer())
  return String.fromCharCode(...b.subarray(8, 16)) === 'WEBPVP8X' && (b[20] & 2) !== 0
}

/** The thumbnails of a picture. None when they cannot be made here within `ms`, which is no reason to stop an upload. */
export async function thumbsOf(file: Blob, ms = 15_000): Promise<Drawn[]> {
  try {
    if (!DRAWABLE.test(file.type) || await moves(file)) return []
    return await within(ms, draw({ source: file, widths: [...THUMB_WIDTHS] }))
  } catch { return [] }
}

/** The browser has no way to play it; anything else that goes wrong may go right another time. */
export class Unplayable extends Error {}

const next = (video: HTMLVideoElement, event: string) => new Promise<void>((done, fail) => {
  video.addEventListener(event, () => done(), { once: true })
  video.addEventListener('error', () => fail(new Unplayable(video.error?.message)), { once: true })
})

/** The picture a video shows one second in, or near its start when it is shorter. Throws when there is none within `ms`. */
export async function posterOf(url: string, ms: number): Promise<Poster> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  try {
    return await within(ms, (async () => {
      const loaded = next(video, 'loadeddata')
      video.src = url
      await loaded
      const { videoWidth: width, videoHeight: height, duration } = video
      // Sound alone, in a container for videos.
      if (!width || !height) throw new Unplayable()
      const there = next(video, 'seeked')
      video.currentTime = duration < 1 ? Math.min(0.1, duration / 2) : 1
      await there
      const frame = await createImageBitmap(video)
      const [cover] = await draw({ source: frame, widths: [posterSize(width, height).width] }, [frame])
      if (!cover) throw new Unplayable()
      return { blob: cover.blob, width, height }
    })())
  } finally {
    // Stops the download and frees the decoder.
    video.removeAttribute('src')
    video.load()
  }
}

/** The cover of a video about to be uploaded, unless it takes too long. */
export async function posterOfFile(file: File): Promise<Poster | null> {
  const url = URL.createObjectURL(file)
  try { return await posterOf(url, 5000) } catch { return null } finally { URL.revokeObjectURL(url) }
}

export function addPoster(form: FormData, { blob, width, height }: Poster) {
  form.append('poster', blob)
  form.append('width', String(width))
  form.append('height', String(height))
}
