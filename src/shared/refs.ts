/** Page ids a body mentions: `:page{#id}`, `:page[text]{#id}` and `[text](page:id)`. */
const MENTION_RE = /:page(?:\[[^\]\n]*\])?\{#([^}\s]+)\}|\]\(page:([^)\s]+)\)/g
const IMAGE_RE = /!\[[^\]]*\]\(file:([0-9A-Z]+)/g

export const mentionedIds = (md: string) => [...new Set([...md.matchAll(MENTION_RE)].map(m => m[1] ?? m[2]))]
/** Uploaded files a body shows as images. */
export const imageIds = (md: string) => [...new Set([...md.matchAll(IMAGE_RE)].map(m => m[1]))]
