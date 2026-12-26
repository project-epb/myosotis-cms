/**
 * The body a new React component page starts with. It teaches `interface Props`: the include panel builds its form
 * from it (shared/params.ts), so every hint the form reads is named here.
 */
export const COMPONENT_TEMPLATE = `import { useState } from 'react'
import { useViewingPage } from 'myo:context'

// 组件的参数。嵌入到别的页面后，点一下嵌入块，就能按这里的声明填表：
// 注释是说明，@default 是默认值提示，? 表示选填，'a' | 'b' 会变成下拉选项，
// @role textarea 会变成多行文本框。
export interface Props {
  /**
   * 卡片标题
   * @default 计数器
   */
  title?: string
  /**
   * 边框颜色
   * @default 灰
   */
  color?: '灰' | '蓝' | '绿'
  /** 嵌入时包住的正文 */
  children?: React.ReactNode
}

// 样式直接写 Tailwind 类名。类名要完整写出来，拼接的（\`border-\${color}\`）不生效。
const COLORS = { 灰: 'border-line-strong', 蓝: 'border-blue-400', 绿: 'border-green-500' }

// 也可以手写：::include{#本页ID title="标题" color="蓝"}
// 用 :::include{#本页ID} … ::: 包住的正文会作为 children 传进来。
// 这样传入的参数都是文字，要当数字用时先转换：Number(count)
export default function Counter({ title = '计数器', color = '灰', children }: Props) {
  const [n, setN] = useState(0)
  // 读者正在看的页面；它的属性在 page.properties 里，按属性名取。
  const page = useViewingPage()
  // 定时器、事件监听要放进 useEffect，并返回清理函数：组件更新或离开页面时才能停下来。
  return (
    <div className={\`rounded-xl border bg-surface p-4 \${COLORS[color]}\`}>
      <strong>{title}</strong>（在「{page.title}」里）
      <div className="my-2">{children}</div>
      <button className="cursor-pointer rounded-md bg-accent-soft px-3 py-1 text-accent hover:bg-accent hover:text-paper" onClick={() => setN(n + 1)}>点了 {n} 次</button>
    </div>
  )
}
`
