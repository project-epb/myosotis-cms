// Shapes stored in revision slots. Everything here is part of the persisted format:
// renaming a field is a data migration, not a refactor.

export type PropType =
  | 'text' | 'number' | 'checkbox' | 'date' | 'url'
  | 'select' | 'multi_select' | 'files' | 'relation'

export const PROP_TYPE_LABEL: Record<PropType, string> = {
  text: '文本', number: '数字', checkbox: '勾选', date: '日期', url: '链接',
  select: '单选', multi_select: '多选', files: '文件', relation: '关联',
}

export interface SelectOption { id: string, name: string, color: string }

export interface PropertyDef {
  id: string
  name: string
  type: PropType
  /** Hidden from the CMS API. */
  internal?: boolean
  options?: SelectOption[]
  /** relation: target collection page id */
  target?: string
  /** relation: allow more than one target */
  multiple?: boolean
}

export interface CollectionSchema { properties: PropertyDef[] }

export type FilterOp = 'is' | 'is_not' | 'contains' | 'empty' | 'not_empty' | 'gt' | 'lt'
export interface ViewFilter { property: string, op: FilterOp, value?: unknown }
export interface ViewSort { property: string, direction: 'asc' | 'desc' }

export interface ViewDef {
  id: string
  name: string
  type: 'table' | 'gallery'
  filters: ViewFilter[]
  sorts: ViewSort[]
  /** Visible property ids in order; sys.title is always shown first. */
  columns: string[]
  /** gallery: a files property id, or COVER_FROM_BODY for the first image in the body */
  cover?: string
}

export const COVER_FROM_BODY = 'sys.body_image'

export type DateValue = { start: string, end?: string }
export type PropValue = string | number | boolean | string[] | DateValue | null

/** props slot: property id → value. System properties use the reserved `sys.` prefix. */
export type Props = Record<string, PropValue>

export const SYS = {
  title: 'sys.title',
  /** Addresses: the first is canonical, the rest are aliases that redirect to it. */
  slugs: 'sys.slugs',
  /** Own visibility setting; absent means inherit from the parent. */
  visibility: 'sys.visibility',
  /** An emoji, an image URL, or `file:<id>`. */
  icon: 'sys.icon',
  /** An image URL or `file:<id>`. */
  cover: 'sys.cover',
  /** Plain-text summary for sites: meta description, listings. */
  description: 'sys.description',
} as const

/** Gallery cover taken from the page's own cover (sys.cover). */
export const COVER_FROM_PAGE = 'sys.cover'

/** Page mentions inside plain-text property values use the body's token, `:page{#<id>}`. */
export const TEXT_MENTION = /:page\{#([^}\s]+)\}/g

/** API token roles, least privileged first. */
export const ROLES = ['public_reader', 'reader', 'editor', 'admin'] as const
export type Role = typeof ROLES[number]
export const ROLE_LABEL: Record<Role, string> = { public_reader: '公开读者', reader: '读者', editor: '编辑', admin: '管理员' }
export const ROLE_HINT: Record<Role, string> = {
  public_reader: '只读公开页面，给网站用',
  reader: '读公开与工作区可见的页面',
  editor: '另可修改「工作区可编辑」的页面',
  admin: '读写全部页面，包括私人页面和结构操作',
}

/** Visibility levels, lowest first. */
export const VISIBILITY = ['private', 'workspace', 'workspace_edit', 'public'] as const
export type Visibility = typeof VISIBILITY[number]
export const VISIBILITY_LABEL: Record<Visibility, string> = { private: '私人', workspace: '工作区可读', workspace_edit: '工作区可编辑', public: '公开' }
export const atLeast = (v: Visibility, min: Visibility) => VISIBILITY.indexOf(v) >= VISIBILITY.indexOf(min)
/** Lowest visibility a role may read. Anonymous readers count as public_reader. */
export const readFloor = (role: Role): Visibility => role === 'admin' ? 'private' : role === 'public_reader' ? 'public' : 'workspace'
/** The page's own setting, or undefined to inherit. */
export function ownVisibility(props: Props): Visibility | undefined {
  const v = props['sys.visibility']
  return typeof v === 'string' && (VISIBILITY as readonly string[]).includes(v) ? v as Visibility : undefined
}

// Reserved so an alias never shadows a system path or impersonates the service.
const RESERVED_ALIASES = new Set(['api', 'admin', 'app', 's', 'share', 'files', 'mcp', 'www', 'sili', 'login', 'settings', 'help', 'docs', 'static', 'assets'])
/** Error message for an unusable workspace alias (expects lowercase input), or null. */
export function aliasProblem(alias: string): string | null {
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(alias)) return '别名需要 3–32 个字符：小写字母、数字或连字符，以字母开头'
  if (RESERVED_ALIASES.has(alias)) return `「${alias}」是保留词`
  return null
}

export const normalizeSlug = (raw: string) => raw.normalize('NFC').trim()
/** Error message for an unusable slug, or null. Same rules as epb-universe so migrated slugs stay valid. */
export function slugProblem(slug: string): string | null {
  if (!slug) return 'slug 不能为空'
  if (/[/\\#?%]/.test(slug)) return `slug「${slug}」不能包含 / \\ # ? %`
  if (/^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug)) return `slug「${slug}」不能是 UUID`
  return null
}
export function slugsOf(props: Props): string[] {
  const v = props['sys.slugs']
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').map(normalizeSlug).filter(Boolean) : []
}

/** sys.icon / sys.cover values that point at an image rather than an emoji. */
export const isImageRef = (v: string) => v.startsWith('file:') || /^https?:\/\//.test(v)
export const refUrl = (v: string, file: (id: string) => string) => v.startsWith('file:') ? file(v.slice(5)) : v

/** Thumbnail widths `/files/:id?w=` serves. Any other width gets the original, so a visitor cannot burn transforms. */
export const THUMB_WIDTHS = [320, 800, 1600] as const
export type ThumbWidth = typeof THUMB_WIDTHS[number]
// SVG cannot be resized and GIF may lose frames; both are always served as they are.
const THUMBABLE = /^image\/(jpeg|png|webp|heic|tiff)$/
/** Whether a thumbnail at width `w` is smaller than the file itself. When it is not, use the original's URL. */
export const thumbShrinks = (f: { mime: string, width?: number | null }, w: number) => THUMBABLE.test(f.mime) && (!f.width || f.width > w)
/** `/files/<id>`, or its thumbnail at width `w`. `base` is the origin for absolute URLs. */
export const fileUrl = (id: string, w?: ThumbWidth, base = '') => `${base}/files/${id}${w ? `?w=${w}` : ''}`

// Longest real emoji ZWJ sequences (couples with two skin tones) are 10 code points; anything heavier is
// a combining-mark "bomb" that would spill over its box.
const MAX_EMOJI_CODE_POINTS = 10
const MAX_IMAGE_REF = 2048
const graphemes = (s: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].length

/** Error message for an unusable icon (single emoji, or an image reference), or null. */
export function iconProblem(v: string): string | null {
  if (isImageRef(v)) return v.length > MAX_IMAGE_REF ? '图标地址太长' : null
  if (graphemes(v) !== 1 || [...v].length > MAX_EMOJI_CODE_POINTS) return '图标只能是一个 emoji，或图片地址'
  return null
}
/** Error message for an unusable cover (image reference only), or null. */
export function coverProblem(v: string): string | null {
  if (!isImageRef(v)) return '封面只能是图片地址或上传的文件'
  return v.length > MAX_IMAGE_REF ? '封面地址太长' : null
}

export const SLOT_ROLES = ['main', 'props', 'schema', 'views'] as const
export type SlotRole = typeof SLOT_ROLES[number]

export interface SlotsPayload {
  main?: string
  props?: Props
  schema?: CollectionSchema
  views?: ViewDef[]
}

export const OPTION_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const

/** Coalescing window for consecutive edits by the same user. */
export const COALESCE_MS = 10 * 60 * 1000

// Keys are sorted so the same props always hash to the same content row.
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, sortKeys((value as Record<string, unknown>)[k])]))
  }
  return value
}

export function encodeSlot(role: SlotRole, value: unknown): string {
  if (role === 'main') return value as string
  return JSON.stringify(sortKeys(value), null, 1)
}

export function decodeSlot(role: SlotRole, body: string): unknown {
  if (role === 'main') return body
  return JSON.parse(body)
}
