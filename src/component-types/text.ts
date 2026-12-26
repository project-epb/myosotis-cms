/**
 * TypeScript prints a string literal's characters beyond ASCII as `\uXXXX`. A backslash that belongs to the text comes
 * doubled, so what follows one is left alone.
 */
export const unescapeText = (text: string) =>
  text.replace(/\\\\|\\u([0-9a-fA-F]{4})/g, (all, code?: string) => {
    const n = code ? parseInt(code, 16) : 0
    return n > 0x9f ? String.fromCharCode(n) : all
  })
