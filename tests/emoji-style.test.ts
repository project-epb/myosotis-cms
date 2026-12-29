import { expect, test } from 'bun:test'
import { drawingsOf } from '../src/client/ui/icons/build'
import { emojiUrl } from '../src/shared/emoji-style'
import { faviconUrl } from '../src/shared/favicon'
import { mentionIconOf } from '../src/shared/markdown'

test('one drawing with or without FE0F, and one for each skin tone', () => {
  expect(emojiUrl('twemoji', '❤️')).toBe('/myo-emoji/twemoji/2764.svg')
  expect(emojiUrl('twemoji', '❤')).toBe('/myo-emoji/twemoji/2764.svg')
  expect(emojiUrl('fluent', '👋🏽', 'https://e.x')).toBe('https://e.x/myo-emoji/fluent/1f44b-1f3fd.svg')
  expect(emojiUrl('fluent', '👩‍❤️‍👩')).toBeNull()
  expect(emojiUrl('twemoji', '👩🏻‍❤️‍👩🏿')).toBe('/myo-emoji/twemoji/1f469-1f3fb-200d-2764-200d-1f469-1f3ff.svg')
  expect(emojiUrl('twemoji', '#️⃣')).toBe('/myo-emoji/twemoji/23-20e3.svg')
})

test('what a style has no drawing of is left to the system', () => {
  expect(emojiUrl('system', '🐱')).toBeNull()
  expect(emojiUrl('fluent', '🇯🇵')).toBeNull()
  expect(emojiUrl('twemoji', '🇯🇵')).toBe('/myo-emoji/twemoji/1f1ef-1f1f5.svg')
  // An icon may be a letter, and a tone may follow what has none.
  for (const v of ['猫', 'A', '#', '1', '🐱🏽', '🐱🐱', '']) expect(emojiUrl('twemoji', v)).toBeNull()
})

test('a page link and the browser tab show the drawing too', () => {
  const page = { icon: '🐱', kind: 'page', bodyLen: 1 }, file = (id: string) => `/files/${id}`
  expect(mentionIconOf(page, file, 'fluent', 'https://e.x')).toEqual({ image: 'https://e.x/myo-emoji/fluent/1f431.svg' })
  expect(mentionIconOf(page, file)).toEqual({ emoji: '🐱' })
  expect(faviconUrl('🐱', null, 'twemoji')).toBe('/myo-emoji/twemoji/1f431.svg')
  expect(faviconUrl('🇯🇵', null, 'fluent')).toStartWith('data:image/svg+xml,')
})

test('drawings are found by code point however the package writes it, renamed ones too', () => {
  const find = drawingsOf({ '0023-20e3': 'keycap', '1f431': 'cat-face' }, { width: 36, height: 36, icons: { 'keycap-hash': { body: '<a/>' }, 'cat-face': { body: '<b/>', width: 40 } }, aliases: { keycap: { parent: 'keycap-hash' } } })
  expect(find('#️⃣')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><a/></svg>')
  expect(find('🐱')).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 36"><b/></svg>')
  expect(find('🐶')).toBeNull()
})
