/** The deployment is frozen (READ_ONLY; spec: 2026-12-27-read-only-mode). `reason` is the deployer's words, or empty. */
export interface ReadOnly { reason: string }

/** On every /api response while read-only: the reason, URI-encoded, or `-` without one. */
export const READ_ONLY_HEADER = 'x-myo-read-only'
export const readOnlyToHeader = (s: ReadOnly) => encodeURIComponent(s.reason) || '-'
export const readOnlyFromHeader = (v: string | null): ReadOnly | null =>
  v === null ? null : { reason: v === '-' ? '' : decodeURIComponent(v) }

/** The variable's value: the reason. `true` freezes without one; unset, empty or `false` is normal. */
export function parseReadOnly(value: string | undefined): ReadOnly | null {
  const v = value?.replace(/\s+/g, ' ').trim()
  return !v || v === 'false' ? null : { reason: v === 'true' ? '' : v }
}

/** What people are told, and what it means for them where they are. */
const said = ({ reason }: ReadOnly) => `网站暂时只读${reason ? `：${reason.replace(/[。.]+$/, '')}` : ''}。`
export const readOnlyText = (s: ReadOnly) => `${said(s)}可以浏览，不能编辑。`
export const readOnlyLoginText = (s: ReadOnly) => `${said(s)}恢复之前不能登录。`

/** What agents are told: they must not take a refusal for a save, nor keep retrying. */
export const readOnlyToolText = ({ reason }: ReadOnly) =>
  `This site is read-only for now${reason ? ` (reason given: ${reason})` : ''}. Nothing was changed or saved. Reading still works. Do not keep retrying: tell the person, and try again once editing is back on.`
