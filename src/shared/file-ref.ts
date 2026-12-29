// How stored files are written down (spec: 2026-12-27-upload-refs): `upload:<id>` in content, `/files/<id>` as an
// address, either with an extension that only tells the reader what the file is. Compare and look up ids, never the
// written reference: the extension may be missing or wrong.

/** What a reference starts with; take it from here. Never `file:`, a URI scheme that names files on the reader's own machine (RFC 8089). */
export const UPLOAD = 'upload:'

/** `<id>.<ext>` as the id alone. What follows (`#t=1`) stays. */
export const dropExt = (s: string) => s.replace(/^([\w-]+)\.[^?#]*/, '$1')

/** What follows the file in a reference, `#` included: a moment of a video, the part of a picture an icon shows. */
export const fragmentOf = (ref: string) => /#.*/s.exec(ref)?.[0] ?? ''

/** The id in `upload:<id>`, whatever extension and fragment follow it; null for anything else. */
export const fileIdOf = (ref: string) => ref.startsWith(UPLOAD) ? dropExt(ref.slice(UPLOAD.length).split('#')[0]) : null

const ID = '[0-9A-HJKMNP-TV-Z]{26}'
const URL_RE = new RegExp(`^(?:https?://[^/]+)?/files/(${ID})(?:\\.[^/?#]*)?(?:#.*)?$`)
/** The id in a file's own address, whole and without a query, with or without a fragment; null for anything else. */
export const fileIdInUrl = (url: string) => URL_RE.exec(url)?.[1] ?? null

const ANY_RE = new RegExp(`(?:${UPLOAD}|/files/)(${ID})`, 'g')
/** Every id written as a reference or an address anywhere in a text of any kind, code and comments included. */
export const fileIdsIn = (text: string) => [...new Set([...text.matchAll(ANY_RE)].map(m => m[1]))]

/** What is known of a file where it is written down. */
export interface FileKind { mime: string, name?: string | null }

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/apng': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'image/heic': 'heic', 'image/heif': 'heif', 'image/tiff': 'tiff', 'image/bmp': 'bmp', 'image/jxl': 'jxl', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/webm': 'weba',
  'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'font/otf': 'otf', 'font/collection': 'ttc',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'application/gzip': 'gz', 'application/x-7z-compressed': '7z', 'application/epub+zip': 'epub',
  'application/json': 'json', 'application/xml': 'xml', 'text/xml': 'xml', 'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv', 'text/html': 'html', 'text/css': 'css',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

/** A file's extension by its type, else by its name; '' when neither says. */
export function fileExt({ mime, name }: FileKind): string {
  const known = EXT[mime.split(';')[0].trim().toLowerCase()]
  if (known) return known
  // A letter is asked for: 「报告 v1.2」 has no extension.
  return /\.(?=\d*[a-z])([a-z\d]{1,10})$/i.exec(name ?? '')?.[1].toLowerCase() ?? ''
}

/** The reference to write into content. */
export const fileRef = (f: { id: string } & FileKind) => { const ext = fileExt(f); return `${UPLOAD}${f.id}${ext && `.${ext}`}` }
