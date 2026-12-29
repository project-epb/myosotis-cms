/**
 * Writes src/shared/emoji-drawn.ts: which emoji each style can show. Run after upgrading emojibase-data or one of the
 * @iconify-json packages: `bun scripts/emoji-drawn.ts`.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { toneless } from '../src/shared/emoji-style'
import { STYLE_PACKAGES, drawingsOf, everyEmoji } from '../src/client/ui/icons/build'

const read = async (file: string) => JSON.parse(await readFile(`node_modules/${file}.json`, 'utf8'))

/** Sorted code points as the inside of a character class. */
function ranges(points: number[]) {
  let out = ''
  for (let i = 0; i < points.length;) {
    let to = i
    while (points[to + 1] === points[to] + 1) to++
    out += String.fromCodePoint(points[i]) + (to > i ? (to > i + 1 ? '-' : '') + String.fromCodePoint(points[to]) : '')
    i = to + 1
  }
  return out
}
/** A pattern for exactly these emoji. */
function pattern(emoji: string[]) {
  const single = emoji.filter(e => [...e].length === 1).map(e => e.codePointAt(0)!).sort((a, b) => a - b)
  const longer = emoji.filter(e => [...e].length > 1).map(e => e.replace('*', '\\*')).sort()
  return [`[${ranges(single)}]`, ...longer].join('|')
}

const all = everyEmoji(await read('emojibase-data/zh/data'))
/** By the styles that draw it: the emoji without a tone, and those that come in tones. */
const found = new Map<string, { plain: Set<string>, toned: Set<string> }>()
const sets = await Promise.all(Object.entries(STYLE_PACKAGES).map(async ([style, name]) => ({ style, find: drawingsOf(await read(`${name}/chars`), await read(`${name}/icons`)) })))
for (const emoji of all) {
  const styles = sets.filter(s => s.find(emoji)).map(s => s.style).join()
  if (!styles) continue
  const { plain, toned } = toneless(emoji)
  if (!found.has(styles)) found.set(styles, { plain: new Set(), toned: new Set() })
  found.get(styles)![toned ? 'toned' : 'plain'].add(plain)
}
const lines = [...found].map(([styles, { plain, toned }]) => `  { styles: ${JSON.stringify(styles.split(','))}, plain: ${JSON.stringify(pattern([...plain]))}, toned: ${JSON.stringify(pattern([...toned]))} },\n`)
await writeFile('src/shared/emoji-drawn.ts', `// Written by scripts/emoji-drawn.ts: the emoji each style has drawings of, as patterns, without FE0F and skin tones.
// \`toned\`: those that also come in skin tones.
export const DRAWN: { styles: string[], plain: string, toned: string }[] = [
${lines.join('')}]
`)

for (const { style, find } of sets) {
  const without = all.filter(e => !find(e) && !toneless(e).toned)
  console.log(`${style}: ${all.length - all.filter(e => !find(e)).length} of ${all.length}; without a tone, missing ${without.length}: ${without.join(' ')}`)
}
