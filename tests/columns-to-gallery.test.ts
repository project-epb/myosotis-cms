import { expect, test } from 'bun:test'
import { columnsToGallery } from '../src/shared/columns-to-gallery'

const columns = (...cols: string[]) => `::::columns\n${cols.map(c => `:::column\n${c}\n:::`).join('\n')}\n::::`
const same = (md: string) => expect(columnsToGallery(md)).toEqual({ md, galleries: [] })

test('columns of pictures become a gallery, row by row, each picture as it was written', () => {
  const md = `前\n\n${columns('![正\\]面](upload:A "t")\n\n![](upload:B)', '[![](upload:C)](https://a.b)', '\n![x](https://a.b/c.png)  \n![](upload:D){width=50%}\n')}\n\n后`
  expect(columnsToGallery(md)).toEqual({
    md: '前\n\n:::gallery{perrow=3}\n![正\\]面](upload:A "t")\n[![](upload:C)](https://a.b)\n![x](https://a.b/c.png)\n![](upload:B)\n![](upload:D){width=50%}\n:::\n\n后',
    galleries: [5],
  })
})

test('several in one body, and one inside another container', () => {
  const two = columns('![](upload:A)', '![](upload:B)')
  const g = ':::gallery{perrow=2}\n![](upload:A)\n![](upload:B)\n:::'
  expect(columnsToGallery(`${two}\n${two}\n\n:::::toggle[甲]\n${two}\n:::::\n`)).toEqual({ md: `${g}\n${g}\n\n:::::toggle[甲]\n${g}\n:::::\n`, galleries: [2, 2, 2] })
})

test('an empty column still counts: the pictures keep their width', () => {
  expect(columnsToGallery(columns('![](upload:A)', '', '![](upload:B)\n![](upload:C)')).md).toBe(':::gallery{perrow=3}\n![](upload:A)\n![](upload:B)\n![](upload:C)\n:::')
})

test('anything besides pictures keeps the columns', () => {
  same(columns('![](upload:A)', '![](upload:B)\n字'))
  same(columns('![](upload:A)', '# 题'))
  same(columns('![](upload:A)', '- ![](upload:B)'))
  same(columns('![](upload:A)', '![](upload:B) :page{#X}'))
  same(columns('![](upload:A)', '[![](upload:B) 字](https://a.b)'))
  same(columns('', ''))
  same(columns('![](upload:A)', ''))
  same(columns('![](upload:A)', '![](upload:B)').replace(':::column', ':::column{.wide}'))
  same(columns('![](upload:A)', '![](upload:B)').replace('::::columns', '::::columns{#x}'))
  same('```\n' + columns('![](upload:A)', '![](upload:B)') + '\n```')
  same(columns('![](upload:A)', '![](upload:B)').replace(/^/gm, '> '))
})
