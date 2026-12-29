import { emojiUrl, type EmojiStyle } from '@/shared/emoji-style'
import { useEmojiStyle } from '../../store'
import { cx } from '../primitives'

/** An emoji as an icon, drawn in `emojiStyle`, the current workspace's unless given. */
export function EmojiIcon({ emoji, size, className, emojiStyle }: { emoji: string, size: number, className?: string, emojiStyle?: EmojiStyle }) {
  const own = useEmojiStyle(), drawn = emojiUrl(emojiStyle ?? own, emoji)
  if (drawn) return <img src={drawn} alt={emoji} width={size} height={size} draggable={false} className={cx('shrink-0', className)} style={{ width: size, height: size }} />
  return <span className={cx('shrink-0 inline-flex items-center justify-center leading-none overflow-hidden', className)} style={{ width: size, height: size, fontSize: size * 0.9 }}>{emoji}</span>
}
