import { describe, expect, test } from 'bun:test'
import { parseCanvas } from '../src/shared/canvas'
import { parseMd } from '../src/shared/markdown'
import { blocksText, canvasBlocks, dropMarks, excerptOf, fillMarks, markedIds, plainBlocks, propertyText, textBlocks } from '../src/shared/page-text'

const titles = new Map([['A', '小乙'], ['EMPTY', '']])
const stored = (md: string) => blocksText(textBlocks(parseMd(md)))
const read = (md: string) => fillMarks(stored(md), titles)
const excerpt = (md: string) => fillMarks(excerptOf(textBlocks(parseMd(md))), titles)

describe('text of a body', () => {
  test('raw HTML, a mention, an image and a link in one paragraph', () => {
    expect(read('<strong>甲</strong> 遇到 :page{#A}，![立绘](upload:F1)，见 [资料](https://example.com)')).toBe('甲 遇到 小乙，[图片：立绘]，见 资料')
  })
  test('mentions: label, title, no title, not visible', () => {
    expect(read(':page[老乙]{#A}、:page{#A}、:page{#EMPTY}、:page{#GONE}')).toBe('老乙、小乙、未命名、未知页面')
    expect(read('[老乙](page:A)、[](page:A)、[**乙** ![](upload:F)](page:A)')).toBe('老乙、小乙、乙 [图片]')
  })
  test('links without words keep a web address, never a file id', () => {
    expect(read('https://a.example/x 和 [](https://b.example) 和 [](upload:F1)。')).toBe('https://a.example/x 和 https://b.example 和 。')
  })
  test('raw HTML: spaces, lines, entities, comments, unread elements', () => {
    expect(read('一<br>二\n三 <!-- 注 --> &lt;四')).toBe('一 二 三 <四')
    expect(read('<div title="a > b">甲</div><div>乙 &amp; 丙</div>')).toBe('甲\n乙 & 丙')
    expect(read('<ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby>字')).toBe('漢字')
    expect(read('<ruby>漢<rt>かん</ruby>字')).toBe('漢字')
    expect(read('<style>\n.a { color: red }\n</style>')).toBe('')
    expect(read('<details>\n<summary>题</summary>\n\n内容\n\n</details>')).toBe('题\n内容')
  })
  test('containers give their content and titles', () => {
    expect(read(':::toggle[关于 :page{#A}]\n折叠\n:::')).toBe('关于 小乙\n折叠')
    expect(read('::::tabs\n:::tab[一]\n甲\n:::\n:::tab[二]\n乙\n:::\n::::')).toBe('一\n甲\n二\n乙')
    expect(read(':::callout{icon="💡"}\n> - 提示 :span[红]{.c-red}\n:::')).toBe('提示 红')
  })
  test('blocks without words leave nothing', () => {
    expect(read('::view{#V1}\n\n::embed{src="https://x.example"}\n\n::toc\n\n::video{src="upload:F"}\n\n::include{#S1}\n\n::notion{type="a" id="b"}\n\n---')).toBe('')
  })
  test('bookmarks: title, else address', () => {
    expect(read('::bookmark{url="https://a.example" title="站"}\n\n::bookmark{url="https://b.example"}')).toBe('站\nhttps://b.example')
  })
  test('includes and templates give only what is written here', () => {
    expect(read(':::include{#T1 名="甲"}\n传入\n:::')).toBe('传入')
    expect(read('我是 :param[名]{default="某人"}，:prop[年龄] 岁\n\n:::slot\n默认\n:::')).toBe('我是 某人， 岁\n默认')
  })
  test('text that only looks like a directive stays', () => {
    expect(read('10:30 见 :emoji[star]{src="upload:F"}')).toBe('10:30 见 :star:')
  })
  test('tables, code and footnotes', () => {
    expect(read('| 名 | 级 |\n| --- | --- |\n| :page{#A} | 3 |')).toBe('名 级\n小乙 3')
    expect(read('正文[^1]\n\n```js\nlet  a\n```\n\n[^1]: 脚注')).toBe('正文\nlet  a\n脚注')
  })
  test('a canvas: notes as bodies, group names, words on lines', () => {
    const at = { x: 0, y: 0, width: 10, height: 10 }
    const canvas = parseCanvas([
      { id: 'n', type: 'text', text: '**见** :page{#A}', ...at }, { id: 'g', type: 'group', label: '一组', ...at },
      { id: 'c', type: 'file', file: 'page:A', ...at }, { id: 'e', fromNode: 'n', toNode: 'g', label: '认识' },
    ].map(o => JSON.stringify(o)).join('\n'))
    expect(fillMarks(blocksText(canvasBlocks(canvas)), titles)).toBe('见 小乙\n一组\n认识')
    expect(fillMarks(excerptOf(canvasBlocks(canvas)), titles)).toBe('见 小乙')
  })
})

describe('marks', () => {
  test('an unlabelled mention is stored by id and leaves the index without a trace', () => {
    const text = stored('甲:page{#A}乙[](page:B)')
    expect(markedIds(text)).toEqual(['A', 'B'])
    expect(dropMarks(text)).toBe('甲乙')
  })
  test('the characters of a mark cannot be written', () => {
    expect(stored('a\uFDD0A\uFDD1b `\uFDD0` ![\uFDD1](upload:F)')).toBe('aAb [图片]')
    expect(markedIds(stored(':page{#A\uFDD0B}'))).toEqual(['AB'])
    expect(plainBlocks('\uFDD0A\uFDD1')[0].text).toBe('A')
  })
  test('a title is put in as it is', () => {
    expect(fillMarks(stored(':page{#A}'), new Map([['A', '$& $1']]))).toBe('$& $1')
  })
  test('text properties follow the same rule and keep their line breaks', () => {
    expect(fillMarks(propertyText('哥哥：:page{#A}\n弟弟：:page[丙]{#C}、:page{#GONE} **x**'), titles)).toBe('哥哥：小乙\n弟弟：丙、未知页面 **x**')
  })
})

describe('excerpt', () => {
  const long = '字'.repeat(60)
  test('starts at the first paragraph with words of its own', () => {
    expect(excerpt(`# 标题\n\n![立绘](upload:F)\n\n\`\`\`\n代码\n\`\`\`\n\n:::toggle[折叠]\n${long}\n:::\n\n后文`)).toBe(long)
    expect(excerpt(`![图](upload:F) 说明${long}`)).toBe(`[图片：图] 说明${long}`)
  })
  test('goes on while it is short, over headings and footnotes', () => {
    expect(excerpt(`短。\n\n## 小节\n\n[^1]: 脚注\n\n${long}\n\n后文`)).toBe(`短。 ${long}`)
    expect(excerpt('短。\n\n也短。')).toBe('短。 也短。')
  })
  test('is cut with an ellipsis, only when something is left out', () => {
    expect(excerpt('字'.repeat(200))).toBe('字'.repeat(200))
    expect(excerpt('字'.repeat(201))).toBe('字'.repeat(200) + '…')
  })
  test('never cuts a mark or a character in two', () => {
    expect(excerpt('字'.repeat(196) + ':page{#A}')).toBe('字'.repeat(196) + '小乙')
    expect(excerpt('字'.repeat(197) + ':page{#A}')).toBe('字'.repeat(197) + '…')
    expect(excerpt('字'.repeat(199) + '😀尾')).toBe('字'.repeat(199) + '😀…')
  })
  test('is empty without paragraphs', () => {
    expect(excerpt('# 只有标题\n\n![](upload:F)')).toBe('')
  })
})
