import { botNameOf } from './log'

// The workspace's statistics page (spec: 2026-12-26-workspace-stats).

export interface Amount { count: number, bytes: number }

export interface Editor {
  /** `person`: in the app itself; `bot`: through a token or a connected app; `system`: imports and rewrites by the system. */
  kind: 'person' | 'bot' | 'system'
  /** Null for `system`, and for a person whose account is gone. */
  name: string | null
  edits: number
}
/** `date` is YYYY-MM-DD in the reader's time zone. */
export interface DayEdits { date: string, web: number, bot: number }

export interface WorkspaceStats {
  storage: {
    /** Bytes of what the live pages hold now, of what only their old versions hold, and of what only trashed pages hold. */
    current: number, history: number, trash: number
    images: Amount, otherFiles: Amount
  }
  trashedPages: number
  /** Collections included. */
  pages: number
  collections: number
  publicPages: number
  characters: number
  edits: number
  days: DayEdits[]
  editors: Editor[]
}

export const STATS_DAYS = 30
const DAY_MS = 86_400_000

/** Number of the day a moment falls on; `offset` as Date.getTimezoneOffset() gives it: minutes, negative east of Greenwich. */
export const dayNumber = (ms: number, offset: number) => Math.floor((ms - offset * 60_000) / DAY_MS)

/** Versions of one source and person on one day; `day` is null before the days shown. */
export interface EditGroup { source: string, userId: string, name: string | null, day: number | null, n: number }

/** A rollback is a click in the app. Sources not known here are the system's own. */
export const editorKind = (source: string): Editor['kind'] =>
  botNameOf(source) !== null ? 'bot' : source === 'web' || source === 'rollback' ? 'person' : 'system'

export function summarizeEdits(groups: EditGroup[], today: number): Pick<WorkspaceStats, 'edits' | 'days' | 'editors'> {
  const first = today - STATS_DAYS + 1
  const days = Array.from({ length: STATS_DAYS }, (_, i): DayEdits => ({ date: new Date((first + i) * DAY_MS).toISOString().slice(0, 10), web: 0, bot: 0 }))
  const editors = new Map<string, Editor>()
  let edits = 0
  for (const g of groups) {
    const kind = editorKind(g.source)
    const name = kind === 'bot' ? botNameOf(g.source) : kind === 'person' ? g.name : null
    const key = kind === 'person' ? `person:${g.userId}` : `${kind}:${name}`
    const editor = editors.get(key) ?? { kind, name, edits: 0 }
    editor.edits += g.n
    editors.set(key, editor)
    edits += g.n
    const day = g.day === null ? undefined : days[g.day - first]
    if (day && kind !== 'system') day[kind === 'bot' ? 'bot' : 'web'] += g.n
  }
  return { edits, days, editors: [...editors.values()].sort((a, b) => b.edits - a.edits) }
}
