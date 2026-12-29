// Data for the icon picker, made when Vite starts (vite.config.ts).
import type { Icon } from './icons'

/** An icon from its words in list.ts and its drawing in lucide. */
export function iconOf(name: string, words: string, node: [tag: string, attributes: Record<string, string>][]): Icon {
  const all = words.split(' ')
  return {
    name, label: all[0], words: [...all.map(w => w.toLowerCase()), name],
    shapes: node.map(([tag, { key: _, ...attributes }]) => `<${tag}${Object.entries(attributes).map(([k, v]) => ` ${k}="${v}"`).join('')}/>`).join(''),
  }
}

interface EmojiSource {
  hexcode: string, label: string, emoji: string, version: number, tags?: string[], group?: number, subgroup?: number
  skins?: { emoji: string, tone?: number | number[] }[]
}
/** Hair and skin tones on their own. */
const COMPONENT = 2

/**
 * What frimousse reads of emojibase's zh/data.json. It searches labels and tags of one language only, so the English
 * ones join the tags.
 */
export function emojiData(zh: EmojiSource[], en: { hexcode: string, label: string, tags?: string[] }[]) {
  const english = new Map(en.map(e => [e.hexcode, [e.label, ...e.tags ?? []]]))
  return zh.filter(e => e.group !== undefined && e.group !== COMPONENT).map(({ hexcode, label, emoji, version, tags = [], group, subgroup, skins }) => {
    const tones = skins?.filter(s => typeof s.tone === 'number').map(s => ({ emoji: s.emoji, tone: s.tone }))
    return { emoji, label, tags: [...new Set([...tags, ...english.get(hexcode) ?? []])], group, subgroup, version, ...(tones && { skins: tones }) }
  })
}

/** What frimousse reads of emojibase's zh/messages.json. */
export function emojiMessages({ groups, subgroups, skinTones }: { groups: { key: string }[], subgroups: { key: string }[], skinTones: { key: string }[] }) {
  return { groups, subgroups: subgroups.filter(s => /^(country|subdivision)-flag$/.test(s.key)), skinTones }
}
