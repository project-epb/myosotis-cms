import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { applyTextDiff } from '../src/server/core/body'
import { applyCanvasEdits, canvasBody, canvasEdits, canvasRefs, parseCanvas, toCanvasFile, type CanvasItem } from '../src/shared/canvas'

const note = (id: string, x = 0, text = id): CanvasItem => ({ id, type: 'text', x, y: 0, width: 10, height: 10, text })
const line = (id: string, fromNode: string, toNode: string, label?: string): CanvasItem => ({ id, fromNode, toNode, ...(label ? { label } : {}) })
const bodyOf = (...items: CanvasItem[]) => items.map(i => JSON.stringify(i) + '\n').join('')
const change = (body: string, c: Parameters<typeof canvasEdits>[1]) => applyCanvasEdits(body, canvasEdits(body, c))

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
  test('a line with the id of a card is unreadable and never replaces or removes the card', () => {
    const body = bodyOf(note('1'), line('1', '1', '1', '甲'))
    expect(parseCanvas(body)).toMatchObject({ nodes: [{ id: '1' }], edges: [], problems: [{ line: 2 }] })
    expect(change(body, { put: [note('1', 5)] })).toBe(bodyOf(note('1', 5), line('1', '1', '1', '甲')))
  })
})

describe('concurrent edits through Yjs', () => {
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

describe('an edit made as text (an agent, a rollback)', () => {
  const replace = (d: Y.Doc, from: string, to: string) => {
    const t = d.getText('main')
    d.transact(() => applyTextDiff(t, t.toString().replace(from, () => to), true))
  }
  test('changes only its lines', () => {
    const d = new Y.Doc(), t = d.getText('main')
    for (const [body, next] of [
      [bodyOf(note('a'), note('b'), note('c')), bodyOf(note('a'), note('b', 7), note('c'))],
      [bodyOf(note('a')), bodyOf(note('a'), note('b'))], ['', bodyOf(note('a'))], [bodyOf(note('a')), ''],
      [bodyOf(note('a'), note('b')).trimEnd(), bodyOf(note('a'), note('b'), note('c'))], ['\n' + bodyOf(note('a')), bodyOf(note('a', 3))],
    ]) {
      t.delete(0, t.length); t.insert(0, body)
      const ranges = applyTextDiff(t, next, true)
      expect(t.toString()).toBe(next)
      for (const r of ranges) expect(r.from === 0 || next[r.from - 1] === '\n').toBe(true)
    }
  })
  test('meets a drag of the same card without breaking either line', () => {
    const [a, b] = pair(bodyOf(note('a', 100), note('b')))
    replace(a, '"x":100', '"x":250'); edit(b, { put: [note('a', 175)] })
    const c = merge(a, b)
    expect(c.problems).toEqual([])
    expect(c.nodes.map(n => n.id).sort()).toEqual(['a', 'b'])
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
  test('fields the spec limits are checked, since what shows them relies on it', () => {
    expect(canvasBody(JSON.stringify({ ...line('e', 'a', 'b'), toSide: 'middle' }))).toHaveProperty('error')
    expect(canvasBody(JSON.stringify({ ...note('a'), width: 0 }))).toHaveProperty('error')
    expect(canvasBody(JSON.stringify({ ...line('e', 'a', 'b'), label: { text: 'x' } }))).toHaveProperty('error')
  })
  test('an id used twice loses nothing: lines of a .canvas file are renamed, cards refused', () => {
    const doc = { nodes: [note('1'), note('2')], edges: [line('1', '1', '2', '甲'), line('1', '2', '1', '乙')] }
    const r = canvasBody(JSON.stringify(doc))
    if ('error' in r) throw new Error(r.error)
    const c = parseCanvas(r.body)
    expect(c.nodes.map(n => n.id)).toEqual(['1', '2'])
    expect(c.edges.map(e => [e.fromNode, e.toNode, e.label])).toEqual([['1', '2', '甲'], ['2', '1', '乙']])
    expect(new Set([...c.nodes, ...c.edges].map(i => i.id)).size).toBe(4)
    expect(canvasBody(JSON.stringify({ nodes: [note('1'), note('1', 5)] }))).toHaveProperty('error')
    expect(canvasBody(bodyOf(note('1'), note('1', 5)))).toHaveProperty('error')
    expect(canvasBody(bodyOf(note('1'), line('1', '1', '1')))).toHaveProperty('error')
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
    note('4', 0, `:page{#01MAQ79SF5NCYHRFCMBBDTR5DE} ![](upload:${file}) ::video{src="upload:01M8GP3KM44RZBFVT3ZH70H8RT"}`),
  ))
  expect(canvasRefs(c)).toEqual({ pages: [id, '01MAQ79SF5NCYHRFCMBBDTR5DE'], views: ['v_abc'], files: [file, '01M8GP3KM44RZBFVT3ZH70H8RT'] })
})
