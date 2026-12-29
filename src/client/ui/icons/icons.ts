/** The ways an icon is drawn, by Phosphor's names for them. */
export const ICON_VARIANTS = { regular: '线条', fill: '实心', duotone: '双色' }
export type IconVariant = keyof typeof ICON_VARIANTS
/** One icon, drawn one way in one colour. */
export interface IconLook { name: string, variant: IconVariant, color: string }

/** `words`: what the search looks at, the label and Phosphor's name among them. `shapes`: what is inside the <svg>. */
export interface Icon { name: string, label: string, words: string[], shapes: Record<IconVariant, string> }
export interface IconGroup { label: string, icons: Icon[] }

/**
 * Each has at least 3:1 contrast on the paper, surface, sunken and accent-soft colours of palette.css, light and dark
 * alike: a file shows one colour in both. That leaves a relative luminance between 0.20 and 0.234.
 */
export const ICON_COLORS = [
  { name: '灰色', value: '#848078' },
  { name: '棕色', value: '#a77559' },
  { name: '红色', value: '#e74445' },
  { name: '橙色', value: '#d15e08' },
  { name: '黄色', value: '#9e7b0c' },
  { name: '绿色', value: '#34923e' },
  { name: '青色', value: '#028f8f' },
  { name: '蓝色', value: '#2b80e3' },
  { name: '紫色', value: '#9a64e5' },
  { name: '粉色', value: '#da4699' },
]

/** The same look must give the same bytes: files are told apart by their hash, and a second one would be kept. */
export const svgOf = (icon: Icon, variant: IconVariant, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" fill="${color}" class="phosphor ${icon.name} ${variant}">${icon.shapes[variant]}</svg>`

/** The look of a file made by svgOf; null for any other. */
export function readSvg(svg: string): IconLook | null {
  const m = /^<svg [^>]*viewBox="0 0 256 256" fill="(#[\da-f]{6})" class="phosphor ([\w-]+) (regular|fill|duotone)">/.exec(svg)
  return m && { name: m[2], variant: m[3] as IconVariant, color: m[1] }
}

/** How well a term matches a word, 0 the best. Latin letters only from the start of a word: "cat" is not in "location". */
function closeness(word: string, term: string) {
  if (word === term) return 0
  if (word.startsWith(term)) return 1
  return (/^[a-z\d]+$/.test(term) ? word.includes(`-${term}`) : word.includes(term)) ? 2 : Infinity
}

/** The icons that match every term of the query, the closest first. */
export function searchIcons(icons: Icon[], query: string): Icon[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return icons
    .map(icon => ({ icon, far: terms.reduce((sum, t) => sum + Math.min(...icon.words.map(w => closeness(w, t))), 0) }))
    .filter(r => r.far < Infinity)
    .sort((a, b) => a.far - b.far)
    .map(r => r.icon)
}

/** Where an arrow key leads in a grid of groups, each starting a row of its own; -1 above the first row. `at` counts through all groups. */
export function step(sizes: number[], columns: number, at: number, key: string): number {
  if (key === 'ArrowLeft') return Math.max(at - 1, 0)
  if (key === 'ArrowRight') return Math.min(at + 1, sizes.reduce((a, b) => a + b, 0) - 1)
  const rows: { start: number, size: number }[] = []
  let start = 0
  for (const size of sizes) {
    for (let i = 0; i < size; i += columns) rows.push({ start: start + i, size: Math.min(columns, size - i) })
    start += size
  }
  const row = rows.findIndex(r => at < r.start + r.size)
  const to = row + (key === 'ArrowDown' ? 1 : -1)
  if (to < 0) return -1
  return to < rows.length ? rows[to].start + Math.min(at - rows[row].start, rows[to].size - 1) : at
}
