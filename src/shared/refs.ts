import { UPLOAD } from './file-ref'
import { MENTION_RE } from './mentions'

/** `:page{#id}` and `:page[text]{#id}`, or a link `[text](page:id)`. */
const LINK_RE = new RegExp(`${MENTION_RE.source}|\\]\\(page:([^)\\s]+)\\)`, 'g')
const IMAGE_RE = new RegExp(String.raw`!\[(?:\\.|[^\]\\])*\]\(${UPLOAD}([0-9A-Z]+)`, 'g')
const VIDEO_RE = new RegExp(String.raw`::video(?:\[[^\]\n]*\])?\{[^}\n]*\bsrc=["']?${UPLOAD}([0-9A-Z]+)`, 'g')

/** Page ids a body mentions, in either way. */
export const mentionedIds = (md: string) => [...new Set([...md.matchAll(LINK_RE)].map(m => m[2] ?? m[3]))]
/** Uploaded pictures and videos a body shows, whose sizes it takes to draw it. */
export const sizedIds = (md: string) => [...new Set([IMAGE_RE, VIDEO_RE].flatMap(re => [...md.matchAll(re)].map(m => m[1])))]
