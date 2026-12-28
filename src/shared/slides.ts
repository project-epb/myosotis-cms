import { parse as parseYaml } from 'yaml'

// The source of a slides page, cut into slides (spec: 2026-12-28-slides). Works on lines, before any Markdown is
// parsed: `---` ends a slide here, while Markdown would read it as a rule or a heading. The cuts must stay those of
// Slidev's own parser (tests/slides.test.ts compares them), so that its files keep their pages.

export interface Slide {
  /** Lines of the source, from 0: `start` holds the opening `---` of its frontmatter, if any; `end` is not included. */
  start: number
  end: number
  /** The line the content begins on. */
  contentStart: number
  data: Record<string, unknown>
  /** What is wrong with the frontmatter, which then counts as empty. */
  problem?: string
  /** The content by the layout's slot it goes to, `default` first. */
  slots: { name: string, md: string }[]
  /** The speaker's note. Never leaves for readers: see readersSource. */
  note: string | null
}

export interface Deck { slides: Slide[], settings: DeckSettings }

export interface DeckSettings {
  /** The page whose children are the layouts. */
  theme: string | null
  /** Width over height. */
  ratio: number
  /** Width of the canvas in px. */
  width: number
  scheme: 'auto' | 'light' | 'dark'
  /** `themeConfig`, as the CSS variables the layouts and themes read. */
  vars: Record<string, string>
}

const DEFAULT_RATIO = 16 / 9, DEFAULT_WIDTH = 980

/** Whether a line leaves an HTML comment open. */
function commentOpen(line: string, open: boolean) {
  let at = 0
  for (;;) {
    const next = line.indexOf(open ? '-->' : '<!--', at)
    if (next < 0) return open
    at = next + (open ? 3 : 4)
    open = !open
  }
}

/** The fence a line opens, or null. Backticks after it make it inline code. */
function fenceOf(line: string) {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
  if (!m || (m[1][0] === '`' && m[2].includes('`')) || (m[1][0] === '~' && !/^ {0,3}~/.test(line))) return null
  return m[1]
}
const closes = (line: string, fence: string) => {
  const run = line.trim()
  return run.length >= fence.length && run === fence[0].repeat(run.length)
}
/** The line that closes the fence opened on line `i`, or `i` itself when none does. */
function skipFence(lines: string[], i: number, fence: string) {
  for (let j = i + 1; j < lines.length; j++) if (closes(lines[j], fence)) return j
  return i
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function readData(source: string): { data: Record<string, unknown>, problem?: string } {
  if (!source.trim()) return { data: {} }
  try {
    // Aliases are off: a few lines of them can grow into gigabytes.
    const data: unknown = parseYaml(source, { maxAliasCount: 0, logLevel: 'error' })
    if (data === null) return { data: {} }
    return isRecord(data) ? { data } : { data: {}, problem: '每行要写成「名字: 值」' }
  } catch (e) {
    return { data: {}, problem: (e as Error).message.split('\n')[0].replace(/:$/, '') }
  }
}

const NOTE = /<!--((?:(?!-->)[\s\S])*)-->\s*$/

const SLOT = /^::\s*([\w.-]+)\s*::\s*$/
function readSlots(content: string): Slide['slots'] {
  const lines = content.split('\n')
  const slots = new Map<string, string[]>([['default', []]])
  let into = slots.get('default')!
  for (let i = 0; i < lines.length; i++) {
    const fence = fenceOf(lines[i])
    if (fence) {
      const end = skipFence(lines, i, fence)
      into.push(...lines.slice(i, end + 1))
      i = end
      continue
    }
    const name = SLOT.exec(lines[i])?.[1]
    if (!name) { into.push(lines[i]); continue }
    if (!slots.has(name)) slots.set(name, [])
    into = slots.get(name)!
  }
  return [...slots].map(([name, l]) => ({ name, md: l.join('\n').trim() }))
}

function cut(source: string): Slide[] {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
  const slides: Slide[] = []
  let start = 0, contentStart = 0, open = false
  const slice = (end: number) => {
    if (start === end) return
    const matter = contentStart > start && lines[start].startsWith('---')
    const { data, problem } = matter ? readData(lines.slice(start + 1, contentStart - 1).join('\n')) : { data: {} }
    let content = lines.slice(contentStart, end).join('\n').trim()
    const note = NOTE.exec(content)
    if (note) content = content.slice(0, note.index).trim()
    slides.push({ start, end, contentStart, data, ...(problem ? { problem } : {}), slots: readSlots(content), note: note ? note[1].trim() : null })
    start = contentStart = end + 1
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()
    if (open) { open = commentOpen(line, true); continue }
    if (line.startsWith('---')) {
      slice(i)
      // Nothing came before the first separator: it is no part of the slide after it.
      if (start === i) start = contentStart = i + 1
      if (line[3] !== '-' && lines[i + 1]?.trim()) {
        start = i
        for (i++; i < lines.length && lines[i].trimEnd() !== '---';) i++
        contentStart = i + 1
      }
      continue
    }
    const fence = fenceOf(line)
    if (fence) i = skipFence(lines, i, fence)
    else open = commentOpen(line, false)
  }
  if (start < lines.length) slice(lines.length)
  return slides
}

function readRatio(v: unknown) {
  const m = typeof v === 'string' ? /^\s*(\d+(?:\.\d+)?)\s*(?:[/:]\s*(\d+(?:\.\d+)?))?\s*$/.exec(v) : null
  const n = typeof v === 'number' ? v : m ? Number(m[1]) / Number(m[2] ?? 1) : NaN
  return n >= 0.2 && n <= 5 ? n : DEFAULT_RATIO
}

/** A value for a style attribute: it must not end its declaration or load anything. */
export const isPlainCss = (v: string) => !!v.trim() && !/[;{}<>\\]|url\(|image-set\(|\/\*/i.test(v)

function readVars(v: unknown): Record<string, string> {
  if (!isRecord(v)) return {}
  return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
    const value = typeof x === 'number' ? String(x) : typeof x === 'string' ? x.trim() : ''
    return /^[\w-]+$/.test(k) && isPlainCss(value) ? [[`--slide-${k}`, value]] : []
  }))
}

export function parseDeck(source: string): Deck {
  const slides = cut(source)
  const head = slides[0]?.data ?? {}
  const width = Number(head.canvasWidth)
  const defaults = isRecord(head.defaults) ? head.defaults : {}
  return {
    slides: slides.map(s => ({ ...s, data: { ...defaults, ...s.data } })),
    settings: {
      theme: typeof head.theme === 'string' ? head.theme.trim() || null : null,
      ratio: readRatio(head.aspectRatio),
      width: width >= 200 && width <= 4000 ? width : DEFAULT_WIDTH,
      scheme: schemeOf(head) ?? 'auto',
      vars: readVars(head.themeConfig),
    },
  }
}

export const schemeOf = (data: Record<string, unknown>) => data.colorSchema === 'light' || data.colorSchema === 'dark' ? data.colorSchema : null

/** A slide the show leaves out. */
export const isHidden = (s: Slide) => s.data.hide === true || s.data.disabled === true

const DECK_SETTINGS = ['theme', 'themeConfig', 'aspectRatio', 'canvasWidth', 'colorSchema']
/**
 * Whether Markdown reads like slides. `layout` alone on top is not enough: posts of static site generators have it
 * too, with rules in their text.
 */
export function looksLikeSlides(source: string) {
  if (!/^---/m.test(source)) return false
  const [head, ...rest] = cut(source)
  return rest.length > 0 && (DECK_SETTINGS.some(k => k in head.data) || rest.some(s => typeof s.data.layout === 'string'))
}

/** The slide the cursor is in, by line from 0; the one before when it is on the `---` between two. */
export function slideAt(slides: Pick<Slide, 'start'>[], line: number) {
  let at = 0
  slides.forEach((s, i) => { if (s.start <= line) at = i })
  return at
}

/**
 * The source as readers may have it: without the speaker's notes and the slides left out of the show. A first slide
 * left out keeps its settings, which are the whole deck's.
 */
export function readersSource(source: string): string {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
  // `defaults` counts for `hide` too.
  return parseDeck(source).slides.reduceRight((out, s, i) => {
    if (isHidden(s) && i) return [...out.slice(0, s.contentStart > s.start ? s.start : s.start - 1), ...out.slice(s.end)]
    if (isHidden(s)) return [...out.slice(0, s.contentStart), '', ...out.slice(s.end)]
    if (s.note === null) return out
    const body = out.slice(s.contentStart, s.end).join('\n')
    const at = NOTE.exec(body)!.index
    return [...out.slice(0, s.contentStart), ...body.slice(0, at).trimEnd().split('\n'), '', ...out.slice(s.end)]
  }, lines).join('\n')
}

/** What is written on the slides, as one Markdown source: for search, links and files. No settings, no notes. */
export const slidesMarkdown = (slides: Slide[]) => slides.flatMap(s => s.slots.map(x => x.md)).filter(Boolean).join('\n\n')
