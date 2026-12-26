import { attachmentEdits } from './attached'
import { apply, ascii, type Edit } from './bytes'
import { heifEdits, isHeif } from './heif'
import { isJpeg, jpegEdits } from './jpeg'
import { isPng, pngEdits } from './png'
import { isVideo, videoEdits } from './video'
import { isWebp, webpEdits } from './webp'

// Removes what tells where, when, with what and by whom a picture or video was taken from JPEG, PNG, WebP, HEIC, AVIF, MP4
// and MOV files, and keeps everything it needs to work: HDR gain maps, motion photos, depth, colour, orientation. Only
// containers are edited, never coded pictures or sound. No runtime APIs, so scripts can use it on stored files. Spec: 2026-12-26-strip-exif.

function editsFor(b: Uint8Array): Edit[] | null {
  if (isJpeg(b, 0)) return jpegEdits(b)
  if (isPng(b)) return pngEdits(b)
  if (isWebp(b)) return webpEdits(b)
  if (isHeif(b)) return heifEdits(b)
  if (isVideo(b, 0)) return videoFileEdits(b)
  return null
}

function videoFileEdits(b: Uint8Array): Edit[] | null {
  // Canon's raw photos share the container.
  const video = ascii(b, 8, 4) === 'crx ' ? null : videoEdits(b, 0, b.length, [])
  // Sound alone is mostly music, whose author and date belong to it.
  if (!video?.pictures) return null
  // A download cut short ends within its samples. They are not something attached, and must not be searched or cleared.
  const cut = ascii(b, video.end + 4, 4) === 'mdat'
  return cut ? video.edits : [...video.edits, ...attachmentEdits(b, video.end, b.length, [], true)]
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
