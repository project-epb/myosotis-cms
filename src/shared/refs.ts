import { UPLOAD } from './file-ref'
import { MENTION_RE } from './mentions'

/** `:page{#id}` and `:page[text]{#id}`, or a link `[text](page:id)`. */
const LINK_RE = new RegExp(`${MENTION_RE.source}|\\]\\(page:([^)\\s]+)\\)`, 'g')
const IMAGE_RE = new RegExp(String.raw`!\[(?:\\.|[^\]\\])*\]\(${UPLOAD}([0-9A-Z]+)`, 'g')

/** Page ids a body mentions, in either way. */
export const mentionedIds = (md: string) => [...new Set([...md.matchAll(LINK_RE)].map(m => m[2] ?? m[3]))]
/** Uploaded files a body shows as images. */
export const imageIds = (md: string) => [...new Set([...md.matchAll(IMAGE_RE)].map(m => m[1]))]
