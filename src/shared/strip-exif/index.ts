import { apply, type Edit } from './bytes'
import { heifEdits, isHeif } from './heif'
import { isJpeg, jpegEdits } from './jpeg'
import { isPng, pngEdits } from './png'
import { isWebp, webpEdits } from './webp'

// Removes what tells where, when, with what and by whom a picture was taken from JPEG, PNG, WebP, HEIC and AVIF files, and
// keeps everything the picture needs to work: HDR gain maps, motion photos, depth, colour, orientation. Only containers are
// edited, never coded image data. No runtime APIs, so scripts can use it on stored files. Spec: 2026-12-26-strip-exif.

function editsFor(b: Uint8Array): Edit[] | null {
  if (isJpeg(b, 0)) return jpegEdits(b)
  if (isPng(b)) return pngEdits(b)
  if (isWebp(b)) return webpEdits(b)
  if (isHeif(b)) return heifEdits(b)
  return null
}

/**
 * The file without that information. Works inside `b` and usually returns a part of it, so `b` is spent afterwards; a
 * Worker has no room for another copy of a 50 MB upload. Other formats, and files too broken to be sure of finding
 * everything, come back untouched.
 */
export function stripExif(b: Uint8Array): Uint8Array {
  try {
    const edits = editsFor(b)
    return edits ? apply(b, edits) : b
  } catch { return b /* a length or offset pointed outside the file; nothing has been written yet */ }
}
