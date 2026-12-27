import { fileUrl, isImageRef, refUrl } from './model'

export const DEFAULT_ICON = '/icon.svg'

const emojiIcon = (emoji: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="54" font-size="88" text-anchor="middle" dominant-baseline="central">${emoji.replace(/[<&]/g, '')}</text></svg>`)}`

/** The browser tab's icon: the first of these icons that is set (the workspace's, then the instance's), else the built-in one. */
export function faviconUrl(...icons: (string | null | undefined)[]): string {
  const icon = icons.find(Boolean)
  if (!icon) return DEFAULT_ICON
  return isImageRef(icon) ? refUrl(icon, id => fileUrl(id, 320)) : emojiIcon(icon)
}
