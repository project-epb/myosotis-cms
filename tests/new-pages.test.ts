import { describe, expect, test } from 'bun:test'
import type { NewPage } from '../src/client/newPageRules'
import type { CollectionSchema } from '../src/shared/model'
import { stubGlobals } from './globals'

// The modules are made for a browser: what they pull in listens on the window from the start.
stubGlobals({
  window: globalThis, addEventListener: () => {}, document: { addEventListener: () => {}, documentElement: { style: { setProperty: () => {}, removeProperty: () => {} } } },
  localStorage: { getItem: () => null, setItem: () => {} },
})
const { ApiError } = await import('../src/client/api')
const { judge, lostProperties, misplaced, nextToSend, placed, unsentBelow } = await import('../src/client/newPageRules')

let clock = 0
const record = (id: string, parentId: string | null = null, more: Partial<NewPage> = {}): NewPage =>
  ({ id, userId: 'ME', parentId, workspaceId: 'WS', kind: 'page', title: '', at: ++clock, state: 'waiting', since: 0, ...more })
const refusal = (status: number, body: unknown) => new ApiError(status, (body as { error?: string } | null)?.error ?? `HTTP ${status}`, body)
const none = new Set<string>()

describe('what an answer means', () => {
  const at = (parentId: string | null) => ({ parentId })
  test('nothing that may pass refuses the page', () => {
    for (const e of [
      new TypeError('Failed to fetch'), new DOMException('timed out', 'TimeoutError'),
      refusal(500, { error: '出错了' }), refusal(503, { error: '只读', code: 'read_only' }), refusal(429, { error: '太多了' }), refusal(401, { error: '未登录' }),
      // A proxy's or a Wi-Fi sign-in page, not the server's own word.
      refusal(403, null), refusal(404, null),
      // The previous deployment, about a page it made for us.
      refusal(409, { error: '页面已存在' }),
    ]) expect(judge(e, at('P')).kind).toBe('wait')
  })
  test('the server saying no is final', () => {
    for (const e of [refusal(404, { error: '页面不存在' }), refusal(403, { error: '没有权限' }), refusal(400, { error: '集合里没有这个属性' }), refusal(409, { error: '页面 id 已被占用', code: 'id_taken' })])
      expect(judge(e, at('P')).kind).toBe('refused')
  })
  test('one page the server stumbles over does not hold up the others; being offline or signed out does', () => {
    expect(judge(refusal(500, { error: '出错了' }), at(null))).toEqual({ kind: 'wait', stop: false })
    expect(judge(new TypeError('Failed to fetch'), at(null))).toEqual({ kind: 'wait', stop: true })
    expect(judge(refusal(401, { error: '未登录' }), at(null))).toEqual({ kind: 'wait', stop: true, signIn: true })
  })
})

describe('the order pages are sent in', () => {
  test('a page waits for its unsent parent, however old it is', () => {
    const child = record('C', 'P'), parent = record('P')
    expect(nextToSend([child, parent], none)?.id).toBe('P')
    expect(nextToSend([child, { ...parent, state: 'created' }], none)?.id).toBe('C')
  })
  test('nothing under a refused page is sent', () => {
    expect(nextToSend([record('P', 'gone', { state: 'local' }), record('C', 'P')], none)).toBeUndefined()
  })
  test('a page that failed this time lets the next one through', () => {
    expect(nextToSend([record('A'), record('B')], new Set(['A']))?.id).toBe('B')
  })
  test('a page thrown away is still sent, to be deleted', () => {
    expect(nextToSend([record('D', null, { state: 'discarded' })], none)?.id).toBe('D')
  })
})

test('the pages thrown away with one are all those below it, whichever was made first', () => {
  const all = [record('G', 'C'), record('C', 'P'), record('P'), record('other'), record('done', 'P', { state: 'created' })]
  expect(unsentBelow(all, 'P').map(r => r.id)).toEqual(['C', 'G'])
})

describe('another place', () => {
  const schema = (...ids: string[]): CollectionSchema => ({ properties: ids.map(id => ({ id, name: id, type: 'text' as const })) })
  test('what the collection there does not define is named, unless it is empty or the page\'s own', () => {
    const props = { 'sys.title': '标题', a: '一', b: '', c: [], d: 0, e: false }
    expect(lostProperties(props, null)).toEqual(['a', 'd', 'e'])
    expect(lostProperties(props, schema('a', 'd'))).toEqual(['e'])
  })
  test('it is sent again as the same page, with only the values that collection takes', () => {
    const r = record('X', 'old', { state: 'local', reason: '没有权限', properties: { a: '一', b: '二' }, collection: { id: 'old', title: '', schema: schema('a', 'b') } })
    const next = placed(r, { parentId: 'new', workspaceId: 'WS2', collection: { id: 'new', title: '', schema: schema('a') } }, 5)
    expect(next).toMatchObject({ id: 'X', parentId: 'new', workspaceId: 'WS2', state: 'waiting', since: 5, properties: { a: '一' } })
    expect(next.reason).toBeUndefined()
    expect(placed(r, { parentId: null, workspaceId: 'WS' }, 5)).not.toHaveProperty('properties')
  })
  test('a page that had been made at the old place is moved, one someone else moved is left there', () => {
    const chosen = record('X', null, { moved: true, workspaceId: 'WS2' })
    expect(misplaced(chosen, { parentId: 'old', workspaceId: 'WS' })).toBe(true)
    expect(misplaced(chosen, { parentId: null, workspaceId: 'WS' })).toBe(true)
    expect(misplaced(chosen, { parentId: null, workspaceId: 'WS2' })).toBe(false)
    expect(misplaced(record('X', 'old'), { parentId: 'elsewhere', workspaceId: 'WS' })).toBe(false)
  })
})
