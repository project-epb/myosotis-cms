// How the emoji in page and workspace icons are drawn (spec: 2026-12-29-emoji-style). What is stored is the emoji.
import { DRAWN } from './emoji-drawn.ts'

export const EMOJI_STYLES = ['system', 'fluent', 'twemoji'] as const
export type EmojiStyle = typeof EMOJI_STYLES[number]
export const EMOJI_STYLE_LABEL: Record<EmojiStyle, string> = { system: '系统自带', fluent: 'Fluent', twemoji: 'Twemoji' }

/** Its code points, as in the name of its file. FE0F is left out: whether it is there depends on where the emoji was typed. */
export const emojiCode = (emoji: string) => [...emoji].map(c => c.codePointAt(0)!.toString(16)).filter(c => c !== 'fe0f').join('-')

/** One tone. A second in a row makes an emoji nobody draws, so it stays and is found in no style. */
const TONE = /(?<![\u{1F3FB}-\u{1F3FF}])[\u{1F3FB}-\u{1F3FF}]/gu
/** An emoji without FE0F and skin tones, and whether it had a tone. */
export function toneless(emoji: string) {
  const bare = emoji.replaceAll('\uFE0F', ''), plain = bare.replace(TONE, '')
  return { plain, toned: plain !== bare }
}

const whole = (pattern: string) => new RegExp(`^(?:${pattern})$`, 'u')
const drawn = DRAWN.map(d => ({ styles: d.styles, plain: whole(d.plain), toned: whole(d.toned) }))

/** The address of an emoji's drawing; null where the system draws it: a style without that emoji, or a letter used as an icon. */
export function emojiUrl(style: EmojiStyle, emoji: string, origin = ''): string | null {
  const { plain, toned } = toneless(emoji)
  return drawn.some(d => d.styles.includes(style) && d[toned ? 'toned' : 'plain'].test(plain)) ? `${origin}/myo-emoji/${style}/${emojiCode(emoji)}.svg` : null
}
