import { compileCss } from '@/shared/css'
import { asc, eq } from 'drizzle-orm'
import type { DB } from '../db'
import { bumpSharedEpoch } from '../cache'
import * as t from '../db/schema'
import { permitted, type Reader } from './access'
import { readSetting, writeSetting } from './instance'
import { HttpError, loadPage, sha1 } from './pages'
import { SYS, contentModelOf } from '@/shared/model'
import { cmsPage } from './cms'

// Which TSX runs (spec: 2026-12-21-page-components). TSX runs on the page itself, with the reader's session, so
// the switch belongs to the instance, and under `review` only the instance owner can let a body run.

export const TSX_MODES = ['off', 'review', 'dangerously-full-access'] as const
export type TsxMode = typeof TSX_MODES[number]
export interface CodeEnv { TSX_MODE?: string, SAFE_MODE?: string, ENABLE_CSS_PAGES?: string }

const isMode = (v: unknown): v is TsxMode => typeof v === 'string' && (TSX_MODES as readonly string[]).includes(v)

export interface CodePolicy {
  /** The effective mode: the instance setting, else the environment, else off. */
  mode: TsxMode
  /** Where `mode` comes from. */
  from: 'setting' | 'env' | 'default'
  /** SAFE_MODE=true: no user code runs anywhere, whatever the mode says. Never overridable. */
  safe: boolean
}

export async function codePolicy(db: DB, env: CodeEnv): Promise<CodePolicy> {
  return codePolicyFrom(await readSetting<string>(db, 'tsxMode'), env)
}
export function codePolicyFrom(setting: string | undefined, env: CodeEnv): CodePolicy {
  const safe = env.SAFE_MODE === 'true'
  if (isMode(setting)) return { mode: setting, from: 'setting', safe }
  if (isMode(env.TSX_MODE)) return { mode: env.TSX_MODE, from: 'env', safe }
  return { mode: 'off', from: 'default', safe }
}

/** Whether style pages load anywhere. On by default, unlike TSX: CSS runs no code. */
export const stylesOn = (env: CodeEnv) => env.ENABLE_CSS_PAGES !== 'false' && env.SAFE_MODE !== 'true'

/** Null clears the setting, so the environment decides again. */
export async function setTsxMode(db: DB, mode: string | null) {
  if (mode !== null && !isMode(mode)) throw new HttpError(400, 'TSX_MODE 只能是 off、review 或 dangerously-full-access')
  await writeSetting(db, 'tsxMode', mode)
  // Cached answers say what may run.
  await bumpSharedEpoch(db)
}

/** The first account runs the instance. scripts/reset-admin.ts takes over the same one: keep its order in step. */
export const instanceOwnerQuery = (db: DB) => db.select({ id: t.user.id }).from(t.user).orderBy(asc(t.user.createdAt), asc(t.user.id)).limit(1)
export async function instanceOwnerId(db: DB): Promise<string | null> {
  const [first] = await instanceOwnerQuery(db)
  return first?.id ?? null
}

export async function approvalOf(db: DB, pageId: string) {
  const [row] = await db.select().from(t.codeApproval).where(eq(t.codeApproval.pageId, pageId))
  return row ?? null
}

let emptyBody: Promise<string> | undefined
const emptySha = () => emptyBody ??= sha1('')

/**
 * Called for every body write of a TSX page. The instance owner's own editor edits stay approved, but only on top
 * of an approved body: typing into code an agent changed must not approve the agent's change. An empty body
 * counts as approved, so a new component page starts out runnable for its owner.
 */
export async function noteCodeWrite(db: DB, pageId: string, w: { userId: string, source: string, before: string | undefined, after: string }) {
  if (w.source !== 'web' || w.userId !== await instanceOwnerId(db)) return
  const approved = (await approvalOf(db, pageId))?.contentSha1 ?? await emptySha()
  if ((w.before ?? await emptySha()) !== approved) return
  await approve(db, pageId, w.after, w.userId)
}

export async function approve(db: DB, pageId: string, contentSha1: string, userId: string) {
  const row = { pageId, contentSha1, approvedBy: userId, approvedAt: Date.now() }
  await db.insert(t.codeApproval).values(row).onConflictDoUpdate({ target: t.codeApproval.pageId, set: row })
}

export interface CodeStatus {
  policy: CodePolicy
  /** sha1 of the body that runs under review, or null when none was approved. */
  approvedSha: string | null
  /** The approved body itself, for a diff against the current one. */
  approvedSource: string | null
  latestSha: string | null
}

export async function codeStatus(db: DB, env: CodeEnv, pageId: string, latestSha: string | null): Promise<CodeStatus> {
  const a = await approvalOf(db, pageId)
  const body = a ? (await db.select({ body: t.content.body }).from(t.content).where(eq(t.content.sha1, a.contentSha1)))[0]?.body ?? null : null
  return { policy: await codePolicy(db, env), approvedSha: a?.contentSha1 ?? null, approvedSource: a ? body ?? '' : null, latestSha }
}

/**
 * What the runtime may execute for page `id` as `reader`: a Markdown page's body, or the TSX source the mode
 * allows. `force` is a share link's root page, readable without the reader's own access. `latest` skips the review:
 * only for a preview, which runs in an origin of its own, without anyone's session.
 */
export async function runnable(db: DB, env: CodeEnv, reader: Reader, id: string, origin: string, force = false, latest = false) {
  const { page, slots, shas } = await loadPage(db, id).catch(() => { throw new HttpError(404, '页面不存在') })
  if (page.deletedAt || page.workspaceId !== reader.workspaceId || (!force && !(await permitted(db, reader, [id])).has(id))) throw new HttpError(404, '页面不存在')
  const base = { id, title: page.title, slug: page.slug }
  if (page.kind === 'collection') throw new HttpError(400, '集合不能作为组件导入')
  if (contentModelOf(slots.props) === 'markdown') {
    // Rendered here, with the page's own props and slot left as markers the runtime fills from React props.
    const { html, styles = [] } = await cmsPage(db, reader, id, origin, { html: true, force, markers: true, noStyles: !stylesOn(env) })
    // The style pages it includes, compiled for the element that lists them in `data-myo-css`.
    const css = styles.map(s => compileCss(s.css, { page: s.id }, origin)).map(c => 'css' in c ? c.css : '').join('')
    return { ...base, model: 'markdown' as const, html: html ?? '', ...(css ? { css, cssPages: styles.map(s => s.id).join(' ') } : {}) }
  }
  if (contentModelOf(slots.props) === 'css') throw new HttpError(400, '组件里还不能导入样式页，请在嵌入组件的页面里用 ::include 引入它')
  if (contentModelOf(slots.props) === 'canvas') throw new HttpError(400, '白板不能导入组件')
  if (contentModelOf(slots.props) === 'slides') throw new HttpError(400, '幻灯片不能导入组件')
  const policy = await codePolicy(db, env)
  if (policy.safe) throw new HttpError(403, '实例处于安全模式，不运行用户代码')
  if (policy.mode === 'off') throw new HttpError(403, '此实例未启用 TSX')
  // Full access trusts the people here, not code they brought from elsewhere: that waits for a look in every mode.
  if (latest || (policy.mode === 'dangerously-full-access' && slots.props?.[SYS.foreign] !== true)) return { ...base, model: 'tsx' as const, source: slots.main ?? '' }
  const a = await approvalOf(db, id)
  if (!a) throw new HttpError(409, '这个组件还没有通过审核')
  if (a.contentSha1 === shas.main) return { ...base, model: 'tsx' as const, source: slots.main ?? '' }
  const [row] = await db.select({ body: t.content.body }).from(t.content).where(eq(t.content.sha1, a.contentSha1))
  return { ...base, model: 'tsx' as const, source: row?.body ?? '' }
}
