import { expect, test } from 'bun:test'
import { markdownParams, tsxParams } from '../src/shared/params'

test('a Markdown template declares its props and slot', () => {
  const r = markdownParams('## :param[title]\n\n来自 :param[who]{default="匿名"}，:param[title] 再用一次\n\n`:param[code]`\n\n::slot')
  expect(r.params).toEqual([{ name: 'title', optional: true }, { name: 'who', optional: true, default: '匿名' }])
  expect(r.children).toBe(true)
  expect(markdownParams('只有 :param[x]').children).toBe(false)
  expect(markdownParams(':::slot\n默认 :param[y]\n:::')).toEqual({ params: [{ name: 'y', optional: true }], children: true })
  expect(markdownParams(':param[lv]{type="number"} :param[job]{options="warrior | mage" description="职业"} :param[lv]{type="text"}').params).toEqual([
    { name: 'lv', optional: true, type: 'number' },
    { name: 'job', optional: true, options: ['warrior', 'mage'], description: '职业' },
  ])
})

test('a TSX page declares its params with interface Props', () => {
  const r = tsxParams(`import x from 'react'
export interface Props {
  /** 职业代码 */
  job: 'warrior' | 'mage' | "archer"
  // 显示名
  name?: string
  lv?: number | string
  children?: React.ReactNode
}
export default function Job(p: Props) { return <b>{p.job}</b> }`)
  expect(r).toEqual({
    children: true,
    params: [
      { name: 'job', optional: false, description: '职业代码', options: ['warrior', 'mage', 'archer'] },
      { name: 'name', optional: true, description: '显示名', type: 'string' },
      { name: 'lv', optional: true, type: 'number | string' },
    ],
  })
  expect(tsxParams('type Props = { a: string }\nexport default () => null')?.params).toEqual([{ name: 'a', optional: false, type: 'string' }])
  expect(tsxParams('export default function A() { return null }')).toBeNull()
  expect(tsxParams(`interface Props {
  /**
   * 标题
   * @default '计数器'
   */
  title?: string
  /** @default 3 */
  n?: number
  /**
   * 诗句
   * @role textarea
   */
  poem?: string
}`)?.params).toEqual([
    { name: 'title', optional: true, description: '标题', default: '计数器', type: 'string' },
    { name: 'n', optional: true, default: '3', type: 'number' },
    { name: 'poem', optional: true, description: '诗句', role: 'textarea', type: 'string' },
  ])
})
