import type { Access } from './model'

export const LOG_ACTIONS = ['create', 'edit', 'rollback', 'move', 'delete', 'restore', 'purge', 'access'] as const
export type LogAction = typeof LOG_ACTIONS[number]

export interface LogDetail {
  /** delete, restore, purge: pages affected, the page itself included. */
  pages?: number
  /** move inside the workspace: parent ids, null for the top level. */
  from?: string | null
  to?: string | null
  /** move between workspaces, seen from the workspace this row belongs to. */
  workspace?: 'in' | 'out'
  /** access: own settings before and after; null inherits. */
  access?: [Access | null, Access | null]
  public?: [boolean | null, boolean | null]
  share?: 'create' | 'change' | 'revoke'
}

/** `gone`: purged, or moved to another workspace. */
export type LogPageState = 'live' | 'trashed' | 'gone'

export interface LogRow {
  id: string, at: number, action: LogAction, pageId: string, title: string, kind: 'page' | 'collection', icon: string | null, state: LogPageState
  revId: string | null, delta: number | null, comment: string, user: string | null, source: string, detail: LogDetail | null
  /** Titles of the parents in `detail` the reader may see, by id. */
  parents: Record<string, string>
  path: string[]
}

/** Agents' cursors, selections and marks. */
export const AGENT_COLOR = '#8b5cf6'

/**
 * The name of the token or connected app a change came through; null for changes made in the app itself. The stored
 * prefix says `agent`, but a token does not tell an AI from a script: the interface calls both a bot (自动程序), as MediaWiki does, never an AI.
 */
export const botNameOf = (source: string | null | undefined): string | null => source?.startsWith('agent:') ? source.slice(6) : null
