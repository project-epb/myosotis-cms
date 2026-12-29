// Data for the icon picker, made when Vite starts (vite.config.ts).
import { emojiCode } from '../../../shared/emoji-style.ts'
import type { Icon, IconVariant } from './icons'

/**
 * An icon from its words in list.ts, the tags Phosphor gives it, and Phosphor's files of it. Tags of several words are
 * split, as a search is.
 */
export function iconOf(name: string, words: string, tags: readonly string[], files: Record<IconVariant, string>): Icon {
  const own = words.split(' ')
  const shapes = Object.entries(files).map(([variant, svg]) => {
    const m = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256" fill="currentColor">(.+)<\/svg>\s*$/.exec(svg)
    if (!m) throw new Error(`Phosphor's ${variant} ${name} is not written as expected`)
    return [variant, m[1]]
  })
  return { name, label: own[0], words: [...new Set([...own, ...tags.flatMap(t => t.split(' ')), name].map(w => w.toLowerCase()))], shapes: Object.fromEntries(shapes) }
}

interface EmojiSource {
  hexcode: string, label: string, emoji: string, version: number, tags?: string[], group?: number, subgroup?: number
  skins?: { emoji: string, tone?: number | number[] }[]
}
/** Hair and skin tones on their own. */
const COMPONENT = 2
const chosen = (all: EmojiSource[]) => all.filter(e => e.group !== undefined && e.group !== COMPONENT)

/** Every emoji there is, in all its skin tones. */
export const everyEmoji = (all: EmojiSource[]) => chosen(all).flatMap(e => [e.emoji, ...(e.skins ?? []).map(s => s.emoji)])

/** Where the drawings of each style come from. */
export const STYLE_PACKAGES = { fluent: '@iconify-json/fluent-emoji-flat', twemoji: '@iconify-json/twemoji' }

interface Drawing { body: string, width?: number, height?: number, left?: number, top?: number }
/** Looks up drawings in an Iconify package: its chars.json and icons.json. */
export function drawingsOf(chars: Record<string, string>, set: { icons: Record<string, Drawing>, aliases?: Record<string, { parent: string }>, width: number, height: number }) {
  // Written there as at least four digits.
  const names = new Map(Object.entries(chars).map(([code, name]) => [code.replace(/(^|-)0+/g, '$1'), name]))
  return (emoji: string): string | null => {
    const name = names.get(emojiCode(emoji)), icon = name && (set.icons[name] ?? set.icons[set.aliases?.[name]?.parent ?? ''])
    if (!icon) return null
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? 0} ${icon.top ?? 0} ${icon.width ?? set.width} ${icon.height ?? set.height}">${icon.body}</svg>`
  }
}

/**
 * What frimousse reads of emojibase's zh/data.json. It searches labels and tags of one language only, so the English
 * ones join the tags.
 */
export function emojiData(zh: EmojiSource[], en: { hexcode: string, label: string, tags?: string[] }[]) {
  const english = new Map(en.map(e => [e.hexcode, [e.label, ...e.tags ?? []]]))
  return chosen(zh).map(({ hexcode, label, emoji, version, tags = [], group, subgroup, skins }) => {
    const tones = skins?.filter(s => typeof s.tone === 'number').map(s => ({ emoji: s.emoji, tone: s.tone }))
    return { emoji, label, tags: [...new Set([...tags, ...english.get(hexcode) ?? []])], group, subgroup, version, ...(tones && { skins: tones }) }
  })
}

/** What frimousse reads of emojibase's zh/messages.json. */
export function emojiMessages({ groups, subgroups, skinTones }: { groups: { key: string }[], subgroups: { key: string }[], skinTones: { key: string }[] }) {
  return { groups, subgroups: subgroups.filter(s => /^(country|subdivision)-flag$/.test(s.key)), skinTones }
}
