import { expect, test } from 'bun:test'
import { columnsToGallery } from '../src/shared/columns-to-gallery'

const columns = (...cols: string[]) => `::::columns\n${cols.map(c => `:::column\n${c}\n:::`).join('\n')}\n::::`
const same = (md: string) => expect(columnsToGallery(md)).toEqual({ md, galleries: [] })

test('columns of pictures become a gallery, row by row, each picture as it was written', () => {
  const md = `前\n\n${columns('![正\\]面](file:A "t")\n\n![](file:B)', '[![](file:C)](https://a.b)', '\n![x](https://a.b/c.png)  \n![](file:D){width=50%}\n')}\n\n后`
  expect(columnsToGallery(md)).toEqual({
    md: '前\n\n:::gallery{perrow=3}\n![正\\]面](file:A "t")\n[![](file:C)](https://a.b)\n![x](https://a.b/c.png)\n![](file:B)\n![](file:D){width=50%}\n:::\n\n后',
    galleries: [5],
  })
})

test('several in one body, and one inside another container', () => {
  const two = columns('![](file:A)', '![](file:B)')
  const g = ':::gallery{perrow=2}\n![](file:A)\n![](file:B)\n:::'
  expect(columnsToGallery(`${two}\n${two}\n\n:::::toggle[甲]\n${two}\n:::::\n`)).toEqual({ md: `${g}\n${g}\n\n:::::toggle[甲]\n${g}\n:::::\n`, galleries: [2, 2, 2] })
})

test('an empty column still counts: the pictures keep their width', () => {
  expect(columnsToGallery(columns('![](file:A)', '', '![](file:B)\n![](file:C)')).md).toBe(':::gallery{perrow=3}\n![](file:A)\n![](file:B)\n![](file:C)\n:::')
})

test('anything besides pictures keeps the columns', () => {
  same(columns('![](file:A)', '![](file:B)\n字'))
  same(columns('![](file:A)', '# 题'))
  same(columns('![](file:A)', '- ![](file:B)'))
  same(columns('![](file:A)', '![](file:B) :page{#X}'))
  same(columns('![](file:A)', '[![](file:B) 字](https://a.b)'))
  same(columns('', ''))
  same(columns('![](file:A)', ''))
  same(columns('![](file:A)', '![](file:B)').replace(':::column', ':::column{.wide}'))
  same(columns('![](file:A)', '![](file:B)').replace('::::columns', '::::columns{#x}'))
  same('```\n' + columns('![](file:A)', '![](file:B)') + '\n```')
  same(columns('![](file:A)', '![](file:B)').replace(/^/gm, '> '))
})
