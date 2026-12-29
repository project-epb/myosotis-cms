import { describe, expect, test } from 'bun:test'
import { emojiData, iconOf } from '../src/client/ui/icons/build'
import { readSvg, searchIcons, step, svgOf } from '../src/client/ui/icons/icons'

const cat = iconOf('cat', '猫 猫咪 宠物 kitty', [['path', { d: 'M8 14v.5', key: '1nzgdb' }], ['circle', { cx: '8', cy: '8', r: '.5', fill: 'currentColor', key: 'a' }]])
const pin = iconOf('map-pin', '定位 地点 location', [['path', { d: 'M1 1', key: 'b' }]])
const paw = iconOf('paw-print', '爪印 猫爪 宠物', [['path', { d: 'M2 2', key: 'c' }]])

describe('an icon as a file', () => {
  test('stands alone: every colour is written out, and the drawing is all there', () => {
    const svg = svgOf(cat, '#2b80e3')
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24"')
    expect(svg).toContain('stroke="#2b80e3"')
    // In an <img>, currentColor is black.
    expect(svg).toContain('<circle cx="8" cy="8" r=".5" fill="#2b80e3"/>')
    expect(svg).not.toContain('currentColor')
    expect(svg).not.toContain('key=')
  })
  test('says which icon it is and in what colour', () => {
    expect(readSvg(svgOf(pin, '#848078'))).toEqual({ name: 'map-pin', color: '#848078' })
  })
  test('a drawing from elsewhere is not one of ours', () => {
    expect(readSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1"/></svg>')).toBeNull()
    expect(readSvg('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" stroke="currentColor" class="lucide lucide-cat"></svg>')).toBeNull()
  })
})

describe('searching icons', () => {
  const find = (q: string) => searchIcons([pin, paw, cat], q).map(i => i.name)
  test('by any part of a Chinese word, the closest first', () => {
    expect(find('猫')).toEqual(['cat', 'paw-print'])
    expect(find('爪')).toEqual(['paw-print'])
  })
  test('English matches from the start of a word: "cat" is not in "location"', () => {
    expect(find('cat')).toEqual(['cat'])
    expect(find(' LOC ')).toEqual(['map-pin'])
    expect(find('print')).toEqual(['paw-print'])
  })
  test('every word has to match', () => {
    expect(find('猫 kitty')).toEqual(['cat'])
    expect(find('猫 location')).toEqual([])
  })
  test('nothing typed finds everything, in order', () => expect(find(' ')).toEqual(['map-pin', 'paw-print', 'cat']))
})

describe('arrow keys in a grid of groups', () => {
  // Three columns: 0 1 2 / 3 4, then 5 6 7 / 8.
  const go = (at: number, key: string) => step([5, 4], 3, at, key)
  test('sideways runs on across rows and groups, and stops at the ends', () => {
    expect([go(2, 'ArrowRight'), go(4, 'ArrowRight'), go(5, 'ArrowLeft')]).toEqual([3, 5, 4])
    expect([go(0, 'ArrowLeft'), go(8, 'ArrowRight')]).toEqual([0, 8])
  })
  test('up and down keep the column across groups', () => {
    expect([go(1, 'ArrowDown'), go(4, 'ArrowDown'), go(6, 'ArrowUp')]).toEqual([4, 6, 4])
  })
  test('a shorter row takes its last one', () => {
    expect([go(2, 'ArrowDown'), go(7, 'ArrowUp'), go(7, 'ArrowDown')]).toEqual([4, 4, 8])
  })
  test('up from the first row leaves the grid; down from the last stays', () => {
    expect([go(1, 'ArrowUp'), go(8, 'ArrowDown')]).toEqual([-1, 8])
  })
})

describe('emoji data for the picker', () => {
  const zh = [
    { hexcode: '1F1E6', label: '区域指标 A', emoji: '🇦', version: 0, order: 1 },
    { hexcode: '1F408', label: '猫', tags: ['宠物'], emoji: '🐈', text: '', type: 1, order: 9, group: 3, subgroup: 34, version: 0.7 },
    { hexcode: '1F3FB', label: '较浅肤色', emoji: '🏻', group: 2, version: 1, order: 2 },
    { hexcode: '1F46B', label: '一男一女', emoji: '👫', group: 1, subgroup: 30, version: 0.6, order: 3, skins: [{ emoji: '👫🏻', tone: 1, label: 'a' }, { emoji: '👩🏻‍🤝‍👨🏼', tone: [1, 2], label: 'b' }] },
  ]
  const en = [{ hexcode: '1F408', label: 'cat', tags: ['pet'] }, { hexcode: '1F46B', label: 'couple' }]
  test('takes in the English names, and leaves out what is not an emoji to choose', () => {
    expect(emojiData(zh, en)).toEqual([
      { emoji: '🐈', label: '猫', tags: ['宠物', 'cat', 'pet'], group: 3, subgroup: 34, version: 0.7 },
      { emoji: '👫', label: '一男一女', tags: ['couple'], group: 1, subgroup: 30, version: 0.6, skins: [{ emoji: '👫🏻', tone: 1 }] },
    ])
  })
})
