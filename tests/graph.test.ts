import { describe, expect, test } from 'bun:test'
import { relationNames } from '../src/shared/graph'
import { mentionedIds } from '../src/shared/refs'

const A = ':page{#01A}', B = ':page{#01B}'
const names = (text: string) => relationNames(text).map(r => r.name)

describe('relation names', () => {
  test('the words before the colon', () => {
    expect(relationNames(`哥哥：${A} `)).toEqual([{ id: '01A', name: '哥哥' }])
    expect(names(`哥哥:${A}`)).toEqual(['哥哥'])
    expect(names(`mentor : ${A}`)).toEqual(['mentor'])
  })
  test('one name for a list, until the segment ends', () => {
    expect(names(`丈夫：-；子女：${A} 、${B} `)).toEqual(['子女', '子女'])
    expect(names(`Husband: -; children: ${A}, ${B}`)).toEqual(['children', 'children'])
    expect(names(`子女：${A}（长子）、${B}`)).toEqual(['子女', '子女'])
    expect(names(`哥哥：${A}；${B}`)).toEqual(['哥哥', null])
    expect(names(`师父：${A}。后来跟随${B}`)).toEqual(['师父', null])
  })
  test('a new name in the same segment', () => {
    expect(names(`哥哥：${A}，妹妹：${B}`)).toEqual(['哥哥', '妹妹'])
    expect(names(`哥哥：${A} 妹妹：${B}`)).toEqual(['哥哥', '妹妹'])
    expect(names(`哥哥：${A}、妹妹：${B}`)).toEqual(['哥哥', '妹妹'])
    expect(names(`丈夫：-，子女：${A}`)).toEqual(['子女'])
  })
  test('several lines, with list marks and emphasis', () => {
    expect(names(`- 哥哥：${A}\n- **妹妹**：${B}`)).toEqual(['哥哥', '妹妹'])
    expect(names(`哥哥：${A}\n${B}`)).toEqual(['哥哥', null])
  })
  test('no name: nothing before the colon, no colon, or a colon that belongs to something else', () => {
    expect(names(`${A} 委员`)).toEqual([null])
    expect(names(`：${A}`)).toEqual([null])
    expect(names(`${A}：${B}`)).toEqual([null, null])
    expect(names(`见 https://example.com/a ${A}`)).toEqual([null])
  })
  test('brackets, numbers and markup around a name are not part of it', () => {
    expect(names(`家人（哥哥：${A}；妹妹：${B}）`)).toEqual(['哥哥', '妹妹'])
    expect(names(`哥哥：${A}（长子）妹妹：${B}`)).toEqual(['哥哥', '妹妹'])
    expect(names(`哥哥（已故）：${A}`)).toEqual(['哥哥（已故）'])
    expect(names(`1. Father: ${A}. Mother: ${B}`)).toEqual(['Father', 'Mother'])
    expect(names(`哥哥：${A}<br>${B}`)).toEqual(['哥哥', null])
    expect(names(`:span[哥哥：${A}]{.c-red}、妹妹：:span[${B}]{.x}`)).toEqual(['哥哥', '妹妹'])
  })
  test('every way to write a mention; the colon and words inside one are not a name', () => {
    expect(names(`师父：:page[老：师]{#01A}、[徒弟](page:01B)`)).toEqual(['师父', '师父'])
    expect(names(`[师父：某人](page:01A)`)).toEqual([null])
    expect(names(`:span[旧友]{.c-red}：${A}`)).toEqual(['旧友'])
    const text = `师父：:page[老师\\[1\\]]{#01A}、[徒弟[2]](page:01B)；:page{#01C}`
    expect(relationNames(text)).toEqual([{ id: '01A', name: '师父' }, { id: '01B', name: '师父' }, { id: '01C', name: null }])
    expect(mentionedIds(text)).toEqual(['01A', '01B', '01C'])
  })
})
