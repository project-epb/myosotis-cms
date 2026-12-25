import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { applyCanvasEdits, canvasBody, canvasEdits, canvasRefs, parseCanvas, toCanvasFile, type CanvasItem } from '../src/shared/canvas'

const note = (id: string, x = 0, text = id): CanvasItem => ({ id, type: 'text', x, y: 0, width: 10, height: 10, text })
const line = (id: string, fromNode: string, toNode: string, label?: string): CanvasItem => ({ id, fromNode, toNode, ...(label ? { label } : {}) })
const bodyOf = (...items: CanvasItem[]) => items.map(i => JSON.stringify(i) + '\n').join('')
const change = (body: string, c: Parameters<typeof canvasEdits>[1]) => applyCanvasEdits(body, canvasEdits(body, c))

describe('canvas edits', () => {
  test('replace one line in place, add at the end, remove', () => {
    const body = bodyOf(note('a'), note('b'), line('e', 'a', 'b'))
    expect(change(body, { put: [note('a', 5), note('c')], remove: ['e'] })).toBe(bodyOf(note('a', 5), note('b'), note('c')))
  })
  test('a last line without a break is not glued to what is added', () => {
    expect(parseCanvas(change(bodyOf(note('a')).trimEnd(), { put: [note('b')] })).nodes.map(n => n.id)).toEqual(['a', 'b'])
  })
  test('lines that cannot be read survive edits and are reported', () => {
    const body = bodyOf(note('a')) + '{"id":"x", broken\n' + bodyOf(note('b'))
    const next = change(body, { put: [note('b', 9)], remove: ['a'] })
    expect(next).toContain('{"id":"x", broken\n')
    expect(parseCanvas(next).problems).toHaveLength(1)
    expect(parseCanvas(next).nodes.map(n => n.x)).toEqual([9])
  })
})

describe('concurrent edits through Yjs', () => {
  const pair = (body: string) => {
    const a = new Y.Doc(), b = new Y.Doc()
    a.getText('main').insert(0, body)
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    return [a, b] as const
  }
  const edit = (d: Y.Doc, c: Parameters<typeof canvasEdits>[1]) => {
    const t = d.getText('main')
    d.transact(() => { for (const e of canvasEdits(t.toString(), c)) { t.delete(e.at, e.remove); t.insert(e.at, e.insert) } })
  }
  const merge = (a: Y.Doc, b: Y.Doc) => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b)
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua)
    expect(a.getText('main').toString()).toBe(b.getText('main').toString())
    return parseCanvas(a.getText('main').toString())
  }
  test('different cards: both kept', () => {
    const [a, b] = pair(bodyOf(note('a'), note('b')))
    edit(a, { put: [note('a', 1)] }); edit(b, { put: [note('b', 2)] })
    const c = merge(a, b)
    expect(c.problems).toEqual([])
    expect(Object.fromEntries(c.nodes.map(n => [n.id, n.x]))).toEqual({ a: 1, b: 2 })
  })
  test('the same card, and two additions: one of the two wins whole, nothing breaks', () => {
    const [a, b] = pair(bodyOf(note('a')))
    edit(a, { put: [note('a', 1), note('n1')] }); edit(b, { put: [note('a', 2), note('n2')] })
    const c = merge(a, b)
    expect(c.problems).toEqual([])
    expect(c.nodes.map(n => n.id).sort()).toEqual(['a', 'n1', 'n2'])
    expect([1, 2]).toContain(c.nodes.find(n => n.id === 'a')!.x)
  })
})

describe('whole bodies from outside', () => {
  test('a .canvas file survives import and export, unknown fields included', () => {
    const doc = { nodes: [{ ...note('a'), styleAttributes: { shape: 'pill' } }], edges: [line('e', 'a', 'a', '兄妹')] }
    const r = canvasBody(JSON.stringify(doc, null, 2))
    expect('body' in r && JSON.parse(toCanvasFile(parseCanvas(r.body)))).toEqual(doc)
  })
  test('a bad item is refused with its place', () => {
    expect(canvasBody(bodyOf(note('a')) + '{"id":"b","type":"text"}')).toEqual({ error: '第 2 行：x 须是数字' })
  })
  test('one item alone is a line, not a document', () => {
    expect(canvasBody(JSON.stringify(note('a')))).toEqual({ body: bodyOf(note('a')) })
  })
})

test('references come from cards and from inside notes', () => {
  const id = '0ZNYND8BC5G4280C6D74ME6J88', file = '01M8GP3KM44RZBFVT3ZH70H8RS'
  const c = parseCanvas(bodyOf(
    { id: '1', type: 'file', file: `page:${id}`, x: 0, y: 0, width: 1, height: 1 },
    { id: '2', type: 'file', file: 'view:v_abc', x: 0, y: 0, width: 1, height: 1 },
    { id: '3', type: 'file', file: 'Notes/a.md', x: 0, y: 0, width: 1, height: 1 },
    note('4', 0, `:page{#01MAQ79SF5NCYHRFCMBBDTR5DE} ![](file:${file})`),
  ))
  expect(canvasRefs(c)).toEqual({ pages: [id, '01MAQ79SF5NCYHRFCMBBDTR5DE'], views: ['v_abc'], files: [file] })
})
