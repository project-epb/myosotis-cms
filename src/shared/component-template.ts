/** The body a new React component page starts with: interactive, and showing props and children at work. */
export const COMPONENT_TEMPLATE = `import { useState } from 'react'
import { currentPage } from 'myo:context'

// 嵌入写法：::include{#本页ID title="标题"}
// 用 :::include{#本页ID} … ::: 包住的正文会作为 children 传进来。
export default function Counter({ title = '计数器', children }: { title?: string, children?: React.ReactNode }) {
  const [n, setN] = useState(0)
  return (
    <div style={{ padding: 16, border: '1px solid #ddd', borderRadius: 12 }}>
      <strong>{title}</strong>（在「{currentPage.title}」里）
      <div style={{ margin: '8px 0' }}>{children}</div>
      <button onClick={() => setN(n + 1)}>点了 {n} 次</button>
    </div>
  )
}
`
