import { emojiUrl, type EmojiStyle } from './emoji-style'
import { fileUrl, isImageRef, refUrl } from './model'

export const DEFAULT_ICON = '/icon.svg'

const emojiIcon = (emoji: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="54" font-size="88" text-anchor="middle" dominant-baseline="central">${emoji.replace(/[<&]/g, '')}</text></svg>`)}`

/** The browser tab's icon: the workspace's, else the instance's, else the built-in one. `style`: the workspace's, for an emoji. */
export function faviconUrl(workspace: string | null | undefined, instance?: string | null, style: EmojiStyle = 'system'): string {
  const icon = workspace || instance
  if (!icon) return DEFAULT_ICON
  return isImageRef(icon) ? refUrl(icon, id => fileUrl(id, 320)) : emojiUrl(style, icon) ?? emojiIcon(icon)
}
