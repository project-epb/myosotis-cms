import { describe, expect, test } from 'bun:test'
import { carried, freeSpot, inside } from '../src/client/ui/canvas/geometry'
import { facing, routes, type Box } from '../src/shared/canvas-lines'
import { NoteText, setText } from '../src/client/ui/canvas/noteText'
import * as Y from 'yjs'
import type { CanvasEdge, CanvasNode } from '../src/shared/canvas'

const card = (id: string, x: number, y: number, width = 100, height = 100): CanvasNode => ({ id, type: 'text', text: '', x, y, width, height })
const group = (id: string, x: number, y: number, width: number, height: number): CanvasNode => ({ id, type: 'group', x, y, width, height })

describe('groups', () => {
  test('hold cards by their centre and other groups only when whole', () => {
    const g = group('g', 0, 0, 300, 300)
    expect(inside(g, [g, card('in', 240, 100), card('out', 260, 100), group('half', 200, 200, 150, 90), group('whole', 10, 10, 50, 50)])).toEqual(['in', 'whole'])
  })
  test('carry what nested groups hold, each once', () => {
    const nodes = [group('outer', 0, 0, 500, 500), group('inner', 50, 50, 200, 200), card('a', 100, 100), card('far', 900, 900)]
    expect(carried(['outer', 'a'], nodes).sort()).toEqual(['a', 'inner', 'outer'])
  })
  test('of the same size and place do not hold each other', () => {
    const nodes = [group('g', 0, 0, 100, 100), group('h', 0, 0, 100, 100)]
    expect(carried(['g'], nodes)).toEqual(['g'])
  })
})

describe('a new card', () => {
  const at = { x: 0, y: 0, width: 100, height: 100 }
  test('stays where it was put when nothing is there, else goes to the nearest free place', () => {
    expect(freeSpot(at, [card('far', 200, 0)])).toEqual(at)
    const there = [card('a', 0, 0, 100, 400)], spot = freeSpot(at, there)
    expect(spot.x >= 120 || spot.x <= -120).toBe(true)
    expect(spot.y).toBe(0)
  })
})

describe('lines', () => {
  const boxes = new Map<string, Box>([['a', card('a', 0, 0)], ['b', card('b', 300, 20)], ['c', card('c', 0, 300)]])
  const line = (id: string, fromNode: string, toNode: string, more: Partial<CanvasEdge> = {}): CanvasEdge => ({ id, fromNode, toNode, ...more })
  test('leave from the side that looks at the other card', () => {
    expect([facing(boxes.get('a')!, boxes.get('b')!), facing(boxes.get('b')!, boxes.get('a')!), facing(boxes.get('a')!, boxes.get('c')!)]).toEqual(['right', 'left', 'bottom'])
  })
  test('keep a side they name, and have no place without both cards', () => {
    const r = routes([line('e', 'a', 'b', { fromSide: 'top' }), line('gone', 'a', 'x')], boxes)
    expect(r.get('e')).toEqual({ from: { side: 'top', x: 50, y: 0 }, to: { side: 'left', x: 300, y: 70 } })
    expect(r.has('gone')).toBe(false)
  })
  test('between the same two cards lie apart, also when they point opposite ways', () => {
    const r = routes([line('1', 'a', 'b'), line('2', 'b', 'a')], boxes)
    expect(r.get('1')!.from.y).not.toBe(r.get('2')!.to.y)
    // Not crossed: the one lower at a is lower at b.
    expect(Math.sign(r.get('1')!.from.y - r.get('2')!.to.y)).toBe(Math.sign(r.get('1')!.to.y - r.get('2')!.from.y))
  })
})

describe('a note being written', () => {
  test('keeps what was typed here when a change arrives', () => {
    const n = new NoteText('one two')
    n.text.insert(7, ' three')
    n.arrive('zero one two')
    expect(n.text.toString()).toBe('zero one two three')
    expect(n.dirty).toBe(true)
    n.write()
    expect(n.dirty).toBe(false)
    n.arrive('zero two three')
    expect(n.text.toString()).toBe('zero two three')
  })
  test('is not disturbed by its own text coming back', () => {
    const n = new NoteText('a')
    n.text.insert(1, 'b')
    const sent = n.write()
    n.text.insert(2, 'c')
    n.arrive(sent)
    expect(n.text.toString()).toBe('abc')
  })
  test('replaces emoji whole', () => {
    const text = new Y.Doc().getText()
    text.insert(0, 'x😀y')
    setText(text, 'x😁y')
    expect(text.toString()).toBe('x😁y')
    expect(text.toDelta()).toEqual([{ insert: 'x😁y' }])
  })
})
