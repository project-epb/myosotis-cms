// Shapes stored in revision slots. Everything here is part of the persisted format:
// renaming a field is a data migration, not a refactor.

import { fileIdOf, fragmentOf } from './file-ref'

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

export const SYS_CREATED = 'sys.created', SYS_UPDATED = 'sys.updated', SYS_IMAGES = 'sys.images'
/** What every page has that a view can show and sort by like a property. `term` is its name in the APIs. */
export const SYSTEM_FIELDS: (PropertyDef & { term: string })[] = [
  { id: SYS_CREATED, name: '创建时间', type: 'date', term: 'created' },
  { id: SYS_UPDATED, name: '编辑时间', type: 'date', term: 'updated' },
  { id: SYS_IMAGES, name: '图片数', type: 'number', term: 'images' },
]

export type FilterOp = 'is' | 'is_not' | 'contains' | 'empty' | 'not_empty' | 'gt' | 'lt'
/**
 * `value` is one value, or for ANY_OF_OPS a list of several: `is` and `contains` hold when any of them does, `is_not`
 * when the property is none of them. A single value is stored bare; an empty list means nothing is chosen yet, and the
 * filter does nothing.
 */
export interface ViewFilter { property: string, op: FilterOp, value?: unknown }
export const ANY_OF_OPS: ReadonlySet<FilterOp> = new Set(['is', 'is_not', 'contains'])
/** The most values one filter takes. */
export const MAX_FILTER_VALUES = 100
export interface ViewSort { property: string, direction: 'asc' | 'desc' }

/** The kinds of view, in the order offered, and what each is called; a new view takes that name. */
export const VIEW_TYPES = ['table', 'gallery', 'board'] as const
export const VIEW_NAME: Record<ViewDef['type'], string> = { table: '表格', gallery: '画廊', board: '看板' }

export interface ViewDef {
  id: string
  name: string
  type: typeof VIEW_TYPES[number]
  filters: ViewFilter[]
  sorts: ViewSort[]
  /** Visible property and SYSTEM_FIELDS ids in order; sys.title is always shown first. */
  columns: string[]
  /** gallery: a files property id, or COVER_FROM_BODY for the first image in the body, else a video's cover */
  cover?: string
  /** board: the select property whose options are the columns. Absent, or no longer a select: the view asks for one. */
  group?: string
}

export const COVER_FROM_BODY = 'sys.body_image'

export type DateValue = { start: string, end?: string }
export type PropValue = string | number | boolean | string[] | DateValue | null

/**
 * A list property's value (multi_select, relation, files) as ids. A lone string counts as one id: a property changed
 * from select keeps its old values until the conversion reaches them, and they must still render, not crash.
 */
export const listOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []

/** props slot: property id → value. System properties use the reserved `sys.` prefix. */
export type Props = Record<string, PropValue>

export const SYS = {
  title: 'sys.title',
  /** Addresses: the first is canonical, the rest are aliases that redirect to it. */
  slugs: 'sys.slugs',
  /** Own member default access (an Access name); absent means inherit from the parent. */
  access: 'sys.access',
  /** Own "published to the web" setting (boolean); absent means inherit from the parent. */
  public: 'sys.public',
  /** An emoji, an image URL, or `upload:<id>`; either picture may name the part to show (icon-cut.ts). */
  icon: 'sys.icon',
  /** An image URL or `upload:<id>`. */
  cover: 'sys.cover',
  /** Where the cover is cut, set by hand: 0 shows the bottom of the image, 1 the top (Notion's convention). Belongs to that cover, never to an image standing in for it. */
  coverPosition: 'sys.cover_position',
  /** Plain-text summary for sites: meta description, listings. */
  description: 'sys.description',
  /** How the main slot is read: `markdown` (absent), `tsx`, a React component's source, `css`, a style page's, or `canvas`, a whiteboard's items (see canvas.ts). */
  contentModel: 'sys.contentModel',
  /** A style page (id) applied to this page and, unless the scope says otherwise, everything below it. */
  style: 'sys.style',
  /** `page`: the style stops at this page. Absent: it reaches the subtree. */
  styleScope: 'sys.styleScope',
  /** How a canvas looks and helps with placing, as words (canvasLook in canvas.ts). */
  canvas: 'sys.canvas',
  /** Own "people of other workspaces may copy this" setting (boolean); absent means inherit. Only counts while the page is public. */
  copyable: 'sys.copyable',
  /** On a copy: the page it was made from, and that page's revision when it was copied inside the instance. */
  copiedFrom: 'sys.copiedFrom',
  /** On a component from another workspace or a zip: true until someone lets it run (core/code.ts). */
  foreign: 'sys.foreign',
} as const

export type ContentModel = 'markdown' | 'tsx' | 'css' | 'canvas' | 'slides'
/**
 * What a component or style page's title is followed by in the admin, to tell it from ordinary pages. Never part of the title;
 * none when the author wrote it there already.
 */
export const modelSuffix = (p: { title: string, contentModel?: string }) => {
  const s = p.contentModel === 'tsx' || p.contentModel === 'css' ? `.${p.contentModel}` : ''
  return s && !p.title.toLowerCase().endsWith(s) ? s : ''
}
export const contentModelOf = (props: Props | undefined): ContentModel => { const m = props?.[SYS.contentModel]; return m === 'tsx' || m === 'css' || m === 'canvas' || m === 'slides' ? m : 'markdown' }

/** The page's own style setting. */
export const ownStyle = (props: Props | undefined): { id: string, pageOnly: boolean } | null => {
  const id = props?.[SYS.style]
  return typeof id === 'string' && id ? { id, pageOnly: props![SYS.styleScope] === 'page' } : null
}

/** Different pages one page may include, and one component import, counting what those lead to. Each is read once however often it is used. */
export const MAX_PAGES = 64

/** Pages a TSX source imports (`myo:page/<id>`). */
export function tsxImports(source: string): string[] {
  return [...new Set([...source.matchAll(/['"]myo:page\/([0-9A-HJKMNP-TV-Z]{26})['"]/g)].map(m => m[1]))]
}

/** Gallery cover taken from the page's own cover (sys.cover), else as COVER_FROM_BODY. */
export const COVER_FROM_PAGE = 'sys.cover'


// ---- access (modelled on Notion) ----

/** Page access levels, lowest first. Stored as their index (0–3) so SQL can compare them. */
export const ACCESS = ['none', 'view', 'edit', 'full'] as const
export type Access = typeof ACCESS[number]
export const ACCESS_LABEL: Record<Access, string> = { none: '无权限', view: '可查看', edit: '可编辑', full: '完全访问' }
export const ACCESS_HINT: Record<Access, string> = {
  none: '看不到这个页面',
  view: '只能阅读',
  edit: '可以修改正文和属性、新建子页面',
  full: '另可修改权限与公开、移动、删除、修改集合结构',
}
export const level = (a: Access) => ACCESS.indexOf(a)
export const accessAt = (n: number): Access => ACCESS[Math.max(0, Math.min(3, n))]

export const MEMBER_ROLES = ['owner', 'member', 'guest'] as const
export type MemberRole = typeof MEMBER_ROLES[number]
export const MEMBER_ROLE_LABEL: Record<MemberRole, string> = { owner: '所有者', member: '成员', guest: '访客' }

/** A workspace's body font; the CSS variable is `--font-<name>`. */
export const BODY_FONTS = ['serif', 'sans', 'mono'] as const
export type BodyFont = typeof BODY_FONTS[number]
export const BODY_FONT_LABEL: Record<BodyFont, string> = { serif: '衬线', sans: '无衬线', mono: '等宽' }

/**
 * A tree entry counts its children up to here and no further: D1 bills every index entry counted, and a collection's
 * count is read again with each page opened inside it.
 */
export const CHILDREN_CAP = 100
export const childrenLabel = (n: number) => n < CHILDREN_CAP ? String(n) : `${CHILDREN_CAP - 1}+`

/** What an API token may do at most, least first. `public` reads published pages only. */
export const TOKEN_CAPS = ['public', 'view', 'edit', 'full'] as const
export type TokenCap = typeof TOKEN_CAPS[number]
/** Levels of a token by workspace id, where they differ from its general one. */
export type WorkspaceCaps = Record<string, TokenCap>
export const TOKEN_CAP_LABEL: Record<TokenCap, string> = { public: '公开读者', view: '只读', edit: '可编辑', full: '完全访问' }
/** A token's scope as the admin shows it: a connected page's title, else workspace names, else every workspace (null). */
export type TokenScopeLabel = { page: string } | { spaces: string[] | null }
/** What a token at each level may do within its scope. */
export function tokenCapSummary(cap: TokenCap, scope: TokenScopeLabel): string {
  if ('page' in scope) {
    const at = `「${scope.page}」及其子页面`
    switch (cap) {
      case 'public': return `和匿名访客一样只能读取${at}中已发布的页面，但不限速；泄露了也不会暴露未发布的内容，适合部署在网站上`
      case 'view': return `可以读取${at}，包括私人页面；不能修改`
      case 'edit': return `可以读取和修改${at}，包括私人页面；不能改权限、移动或删除`
      case 'full': return `在${at}里等同你本人，包括改权限、移动和删除`
    }
  }
  const where = scope.spaces ? scope.spaces.map(n => `「${n}」`).join('、') : '你加入的所有工作区'
  switch (cap) {
    // Same reach as an anonymous visitor, minus the rate limit: a leaked website key exposes nothing unpublished.
    case 'public': return `和匿名访客一样只能读取${where}中已发布的页面，但不限速；泄露了也不会暴露未发布的内容，适合部署在网站上`
    case 'view': return `在${where}里，可以读取成员能看到的页面和已发布的页面；看不到私人页面，不能修改`
    case 'edit': return `在${where}里，可以读取成员能看到的页面，修改成员可编辑的页面；看不到私人页面`
    case 'full': return `在${where}里等同你本人：读写你能访问的全部页面，包括私人页面、权限和结构`
  }
}

// Before access levels a page had one visibility; pages whose own setting predates them keep it in props.
// It is read through this table and replaced by sys.access / sys.public the next time access is changed.
const LEGACY_VISIBILITY: Record<string, { access: Access, public: boolean }> = {
  private: { access: 'none', public: false },
  workspace: { access: 'view', public: false },
  workspace_edit: { access: 'edit', public: false },
  public: { access: 'edit', public: true },
}
export const LEGACY_VISIBILITY_KEY = 'sys.visibility'

/** The page's own member default access, or undefined to inherit. */
export function ownAccess(props: Props): Access | undefined {
  const v = props[SYS.access]
  if (typeof v === 'string' && (ACCESS as readonly string[]).includes(v)) return v as Access
  const legacy = props[LEGACY_VISIBILITY_KEY]
  return typeof legacy === 'string' ? LEGACY_VISIBILITY[legacy]?.access : undefined
}
/** The page's own public setting, or undefined to inherit. */
export function ownPublic(props: Props): boolean | undefined {
  const v = props[SYS.public]
  if (typeof v === 'boolean') return v
  const legacy = props[LEGACY_VISIBILITY_KEY]
  return typeof legacy === 'string' ? LEGACY_VISIBILITY[legacy]?.public : undefined
}
/**
 * Change the page's own access settings: undefined keeps a setting, null makes it inherit. The legacy key is
 * converted on the way, so a page never holds both.
 */
export function setOwnAccess(props: Props, patch: { access?: Access | null, public?: boolean | null }): Props {
  const access = patch.access === undefined ? ownAccess(props) : patch.access ?? undefined
  const pub = patch.public === undefined ? ownPublic(props) : patch.public ?? undefined
  const next = { ...props }
  delete next[LEGACY_VISIBILITY_KEY]; delete next[SYS.access]; delete next[SYS.public]
  if (access !== undefined) next[SYS.access] = access
  if (pub !== undefined) next[SYS.public] = pub
  return next
}

// Reserved so an alias never shadows a system path or impersonates the service.
const RESERVED_ALIASES = new Set(['api', 'admin', 'app', 's', 'share', 'files', 'mcp', 'www', 'myo', 'myosotis', 'login', 'settings', 'help', 'docs', 'static', 'assets',
  'index', 'home', 'sitemap', 'official', 'system', 'support', 'security', 'status', 'cdn', 'mail', 'auth', 'account'])
/**
 * Error message for an unusable workspace alias (expects lowercase input), or null. An alias starts with a letter:
 * never allow a leading `_`, as /s/_… is kept for the system's own addresses.
 */
export function aliasProblem(alias: string): string | null {
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(alias)) return '别名需要 3–32 个字符：小写字母、数字或连字符，以字母开头'
  if (RESERVED_ALIASES.has(alias)) return `「${alias}」是保留词`
  return null
}

/** A page id is a ULID. */
export const isPageId = (s: string) => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(s)

export const normalizeSlug = (raw: string) => raw.normalize('NFC').trim()
/** Error message for an unusable slug, or null: one that would not lead to its page, or would lead away from another. */
export function slugProblem(slug: string): string | null {
  if (!slug) return 'slug 不能为空'
  if (/[/\\#?%]/.test(slug)) return `slug「${slug}」不能包含 / \\ # ? %`
  if (/^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug)) return `slug「${slug}」不能是 UUID`
  // Looked up before ids: it would take over the address of the page that has this id.
  if (isPageId(slug)) return `slug「${slug}」不能写成页面 ID 的样子`
  // Browsers resolve these two as directories; the last is the site's own.
  if (slug === '.' || slug === '..' || slug === 'sitemap.xml') return `「${slug}」是保留词，不能用作 slug`
  // Two slugs that look alike must be alike. The zero-width joiner stays: emoji are built with it.
  if (/(?!\u200d)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(slug)) return `slug「${slug}」里有看不见的字符，请删掉后重新输入`
  return null
}
export function slugsOf(props: Props): string[] {
  const v = props['sys.slugs']
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').map(normalizeSlug).filter(Boolean) : []
}

/** sys.icon / sys.cover values that point at an image rather than an emoji. */
export const isImageRef = (v: string) => fileIdOf(v) !== null || /^https?:\/\//.test(v)
/** The address of what a value points at. A fragment stays, last: the part an icon shows goes with its address. */
export const refUrl = (v: string, file: (id: string) => string) => { const id = fileIdOf(v); return id === null ? v : file(id) + fragmentOf(v) }

/** Thumbnail widths `/files/:id?w=` serves. Any other width gets the original, so a visitor cannot burn transforms. */
export const THUMB_WIDTHS = [320, 800, 1600] as const
export type ThumbWidth = typeof THUMB_WIDTHS[number]
// SVG cannot be resized and GIF may lose frames; both are always served as they are.
const THUMBABLE = /^image\/(jpeg|png|webp|heic|tiff)$/
/** In bytes: Cloudflare Images takes no original over 20 MB, so only a browser can make the thumbnails of these. */
export const LARGE_PICTURE = 20_000_000
/** Whether a thumbnail at width `w` is smaller than the file itself. When it is not, use the original's URL. */
export const thumbShrinks = (f: { mime: string, width?: number | null }, w: number) => THUMBABLE.test(f.mime) && (!f.width || f.width > w)
/**
 * A file's address, or its thumbnail's at width `w`. `base` is the origin for absolute URLs. Never with an extension, though
 * one is accepted: browsers cache by address, and a second spelling is a second download.
 */
export const fileUrl = (id: string, w?: ThumbWidth, base = '') => `${base}/files/${id}${w ? `?w=${w}` : ''}`

/** The size of the cover made for a video shown at this size: 480 on the shorter side, never enlarged. */
export function posterSize(width: number, height: number) {
  const scale = Math.min(1, 480 / Math.min(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
/** The address of a video's cover. Only for one known to have it: any other answers 404. */
export const posterUrl = (id: string, base = '') => `${base}/files/${id}?poster=1`

// Longest real emoji ZWJ sequences (couples with two skin tones) are 10 code points; anything heavier is
// a combining-mark "bomb" that would spill over its box.
const MAX_EMOJI_CODE_POINTS = 10
const MAX_IMAGE_REF = 2048
const graphemes = (s: string) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].length

/** The cover's position set by hand, else null. Exactly 0.5 counts as not set: Notion exports write it for every cover nobody moved. */
export const ownCoverPosition = (props: Props | undefined): number | null => {
  const v = props?.[SYS.coverPosition]
  return typeof v === 'number' && v !== 0.5 ? v : null
}
/** A position set by hand as it is stored: never exactly 0.5, which would count as not set. */
export const storedPosition = (position: number) => {
  const v = Math.round(position * 1000) / 1000
  return v === 0.5 ? 0.501 : v
}

/**
 * The face in a picture, the largest one or that set by hand, as [x, y, w, h], shares of the width and height it is shown with
 * (turned by its EXIF orientation, unlike the size on record); [] when there is none. Where one
 * may be missing, null or undefined means nobody has looked yet.
 * The box is square in pixels, always: w / h is therefore the picture's height / width, and cropPosition reads its shape there.
 */
export type Face = [x: number, y: number, w: number, h: number] | []
export const isFace = (v: unknown): v is Face => Array.isArray(v) && (!v.length || (v.length === 4
  && v.every(n => typeof n === 'number' && n >= 0 && n <= 1) && v[2] > 0 && v[3] > 0 && v[0] + v[2] <= 1.001 && v[1] + v[3] <= 1.001))

/**
 * Where a box shows a picture it crops, as CSS object-position. One rule for every such place: the position set by hand, else
 * the picture's face in the middle, else the middle of a banner and the upper part of a card.
 * For a face the answer is in container units, right for any size and shape of box: the img must fill a box of its own that
 * has `container-type: size`.
 */
export function cropPosition(place: 'banner' | 'card', own: number | null | undefined, face: Face | null | undefined): string {
  if (typeof own === 'number') return `50% ${round((1 - own) * 100)}%`
  if (!face?.length) return place === 'banner' ? '50% 50%' : '50% 0%'
  const [x, y, w, h] = face, tall = w / h
  // The size the picture is drawn at, times a share of it, negated: where its edge goes to bring that share to the box's.
  const across = (share: number) => `max(100cqw,${round(100 / tall)}cqh)*${round(-share)}`
  const down = (share: number) => `max(100cqh,${round(100 * tall)}cqw)*${round(-share)}`
  const middle = y + h / 2
  // Hair starts about half a face above the box. A card has room for it: there a large face goes a little below the middle.
  const top = place === 'banner' ? `50cqh + ${down(middle)}` : `clamp(50cqh + ${down(middle)},${down(y - h / 2)},62cqh + ${down(middle)})`
  return `clamp(100cqw + ${across(1)},50cqw + ${across(x + w / 2)},0px) clamp(100cqh + ${down(1)},${top},0px)`
}
const round = (n: number) => Math.round(n * 10000) / 10000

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
