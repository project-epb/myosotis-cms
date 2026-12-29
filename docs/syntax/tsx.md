# React 组件页面

在空白页点击「创建 React 组件」即可编写 TSX 源码，以默认导出作为组件入口。嵌入时传入的参数与正文分别对应组件的 `props` 与 `children`。组件直接在页面环境中运行并携带当前读者的登录态，是否启用由实例配置项 `TSX_MODE` 控制。

```tsx
import { useState } from 'react'
import { query, useQuery } from 'myo:query'
import Card from 'myo:page/<模板页ID>'

export interface Props {
  /**
   * 小标题
   * @default 最新文章
   */
  title?: string
}

export default function Latest({ title = '最新文章' }: Props) {
  const { data } = useQuery(query('<集合ID>').where('状态', 'is', '已发布').sort('日期', 'desc').limit(5))
  return <section className="grid gap-3 md:grid-cols-2"><h2 className="m-0 md:col-span-2">{title}</h2>{data?.rows.map(r => <Card key={r.id} title={r.title} />)}</section>
}
```

使用 `interface Props` 声明组件参数后，点击编辑器中的嵌入块即可按定义自动生成属性表单：

- 属性前的 JSDoc 注释作为字段说明
- `@default` 提供默认值提示（实际默认值仍需写在解构参数中）
- `?` 标记为可选参数
- 字符串字面量联合类型（如 `'a' | 'b'`）渲染为下拉选项
- `@role textarea` 渲染为多行文本框

通过指令传入的参数均为字符串，作为数值使用时需自行转换（如 `Number(…)`）。

## 可导入模块

| 导入路径 | 说明 |
| --- | --- |
| `react`、`react-dom`、`react-dom/client` | 所有组件共享同一份 React 运行时实例 |
| `myo:context` | 运行时上下文：`site` 为站点信息 `{ name, url }`；`useViewingPage()` 获取当前浏览页面（嵌套时指向最外层页面）；`usePage(页面 ID)` 获取指定页面；`href(页面 ID)` 生成指向目标页面的链接，自动适配后台、公开站点与分享页 |
| `myo:query` | 集合查询构造器 `query(集合 ID)`，支持 `.view(视图 ID)`、`.where(属性名, 运算符, 值)`、`.sort(属性名, 'asc' \| 'desc')`、`.limit(1–50)`、`.offset(n)`。`await` 返回 `{ total, rows }`，`useQuery(q)` 返回 `{ data, error, loading }`。可用运算符：`is` `is_not` `contains` `empty` `not_empty` `gt` `lt`；前三种的值可以是数组，如 `.where('状态', 'is', ['草稿', '待审'])`，满足任意一个即可（`is_not` 则一个都不能是）；多个 `.where()` 需同时满足；属性名之外还支持 `title` 和 `images`（正文里不重复的图片张数），排序另支持 `created`、`updated` |
| `myo:page/<页面 ID>` | 将其他页面作为组件导入：React 组件页导出其默认组件；Markdown 页面渲染为正文组件，`props` 映射到 `:param`，`children` 映射到 `::slot` |
| `https://…` | 任意 ES 模块 URL（如 esm.sh）。引入 React 组件库时请附加 `?external=react,react-dom`，确保共享同一份 React 实例 |

一个组件最多导入 64 个不同的页面，被导入的页面再导入的也算；超过时组件不运行，原位显示原因。

## 样式

直接在 `className` 里写 [Tailwind CSS 4](https://tailwindcss.com/docs) 的类名即可，无需配置。优先用类名，不用行内 `style`：悬停、窄屏和深色模式只有类名能写。行内 `style` 留给运行时算出的值，如 ``style={{ width: `${percent}%` }}``。

```tsx
interface Props { tone?: 'info' | 'warn', children?: React.ReactNode }

const TONES = { info: 'border-accent bg-accent-soft', warn: 'border-red-500 bg-red-500/10' }

export default function Notice({ tone = 'info', children }: Props) {
  return <div className={`rounded-lg border p-4 hover:shadow-md md:p-6 dark:shadow-none ${TONES[tone]}`}>{children}</div>
}
```

- **主题色**：以下名称可用于 `bg-`、`text-`、`border-` 等，深浅色自动切换。Tailwind 自带的颜色（如 `red-500`）不会切换，需要时另写 `dark:`。

  | 名称 | 用途 |
  | --- | --- |
  | `paper` `surface` `sunken` | 页面底色、浮起表面、下凹表面 |
  | `ink` `ink-soft` `muted` | 正文、次级文本、弱化文本 |
  | `line` `line-strong` | 分隔线、较深的边框 |
  | `accent` `accent-soft` `danger` | 强调色、强调色浅背景、警示色 |

- **字体**：`font-body` 是正文字体，另有 `font-sans`、`font-serif`、`font-mono`。
- **类名要完整写在源码里**：类名从源码文本中提取，拼接出来的 `` `bg-${color}-500` `` 不生效。请像上例那样，把完整的类名放进对照表再选。
- **只对组件自己写的元素生效**：传入的 `children` 和导入的 Markdown 页面保持正文原样，`[&_p]:m-0` 这类选择器也选不到其中的元素。
- **弹层用 `<dialog>` 或 `popover` 属性**：它们显示在页面最上层，类名照常有效。`<dialog>` 要加 `m-auto` 才会居中，遮罩用 `backdrop:bg-black/50`。用 `createPortal` 挂到 `document.body` 的内容没有样式。
- **标签自带正文样式**：组件里的 `h2`、`p`、`ul`、`a` 等沿用正文的间距与字号，不需要时用 `m-0`、`text-base` 等覆盖。
- 不支持 `@apply`、自定义配置和插件。工作区的全局 CSS 与样式页优先于这些类名。

## 页面对象字段

`useViewingPage()` 与 `usePage()` 返回的对象包含以下字段：

| 字段 | 说明 |
| --- | --- |
| `id`、`title`、`slug` | 页面标识、标题与路径别名（无 `slug` 时为 `null`） |
| `icon` | `{ type: 'emoji', value }` 或 `{ type: 'image', url }`，未设置时为 `null`。裁切过的图标，`url` 末尾带 `#xywh=percent:<x>,<y>,<w>,<h>`，是要显示的部分占原图宽、高的百分比；直接放进 `<img>` 会显示整张图 |
| `cover`、`description` | 封面图地址与摘要，未设置时为 `null` |
| `kind` | `'page'` 或 `'collection'` |
| `contentModel` | `'markdown'`、`'tsx'`、`'css'` 或 `'canvas'` |
| `createdAt`、`updatedAt` | 毫秒级时间戳 |
| `properties` | 按属性名取值：文本与链接为字符串（提及的页面转为标题），数字为 `number`，勾选为 `true` / `false`，单选为选项名，多选为选项名数组，日期为 `{ start, end? }`，关联为 `[{ id, title, slug }]`，文件为 `[{ id, url, name, mime, size }]` |

- **缺省值处理**：未填写的属性与内部属性均不会出现在 `properties` 中，建议直接在解构时指定默认值；不属于集合的页面，`properties` 为 `{}`。
- **异步占位与兜底**：`usePage` 加载期间组件会自动显示占位态，无需手动判断 loading。页面不存在、无权查看或 ID 为空时，返回 `id` 为 `''`、`properties` 为 `{}` 的空页面对象。
- **批量并发读取**：读取多个页面时请使用 `usePage([ID1, ID2])`，按顺序返回数组。该写法会并发请求，避免连续调用多个 `usePage` 造成的串行等待；读取整张集合请使用 `useQuery`。
- **模拟嵌入预览**：在组件自身页面中，`useViewingPage()` 返回的是组件页本身。如需调试嵌入他处时的效果，可点击预览区上方的「换个页面」切换模拟目标页。

```tsx
import { usePage, useViewingPage } from 'myo:context'

export default function Compare() {
  const { title, properties: { 生力 = 0, 宿敌 } } = useViewingPage()
  const rival = usePage(宿敌?.[0]?.id)
  return <p>{title} {生力} : {rival.properties.生力 ?? '?'} {rival.title}</p>
}
```

## 编写可复用组件

避免在组件内硬编码属性名，可将属性名通过 `props` 暴露给调用方，从而在不同集合间复用同一组件：

```tsx
import { useViewingPage } from 'myo:context'

export interface Props {
  /** 要显示的属性，用逗号隔开 */
  keys?: string
}

export default function Bars({ keys = '生力,灵力' }: Props) {
  const { properties } = useViewingPage()
  return <ul>{keys.split(/[,，]/).map(k => k.trim()).map(k => <li key={k}>{k}：{Number(properties[k]) || 0}</li>)}</ul>
}
```

嵌入时传入 `::include{#<组件 ID> keys="血量,攻击,防御"}`。若集合中的属性改名，调用处的 `keys` 参数须同步更新。

## 最佳实践

组件直接运行在宿主页面中，遵循以下实践可避免内存泄漏、样式污染与安全问题：

- **副作用放入 `useEffect` 并返回清理函数**：定时器、事件监听、订阅与网络请求应置于 `useEffect` 中，并在返回函数里释放资源。模块顶层只放常量、类型与纯函数——组件随时可能卸载重挂，顶层的 `setInterval`、`addEventListener` 无法被回收。
- **保持 DOM 与样式隔离**：不要修改组件边界外的 DOM，也不要向 `body` 或全局标签注入样式。操作自身节点请使用 `ref`，不要使用 `document.querySelector`。
- **避免硬编码数据**：集合中已有的数据应通过 `useQuery` 查询，并处理 `loading` 与 `error` 状态，避免查询失败时整块空白。
- **使用主题色**：颜色优先选用 `bg-surface`、`text-ink` 等主题色类名（见「样式」），图表、SVG 等不便写类名处用同名变量，如 `var(--myo-surface)`，确保亮暗主题下均清晰可读。
- **引用已上传的文件**：写成 `/files/<文件 ID>.png`，扩展名可以省略。ID 要直接写在 `/files/` 后面，用变量拼出来的地址不算作使用中，文件可能被当成没人用的清理掉。
- **使用 `href()` 生成链接**：页面链接请通过 `href(页面 ID)` 构造，不要手动拼接路径（后台、公开站点与分享页的路由前缀不同）。
- **锁定外部依赖版本**：引入外部 ES 模块时写明版本号（如 `https://esm.sh/dayjs@1.11.13`），避免上游更新带来破坏性变更。
- **不要写入敏感信息**：有权限查看组件的人即可看到源码，切勿在代码中写入密钥或令牌。

```tsx
useEffect(() => {
  const timer = setInterval(tick, 1000)
  const abort = new AbortController()
  window.addEventListener('resize', measure, { signal: abort.signal })
  fetch(url, { signal: abort.signal }).then(r => r.json()).then(setData).catch(e => { if (!abort.signal.aborted) setError(e) })
  return () => { clearInterval(timer); abort.abort() }
}, [url])
```

组件保存后（开启审核模式时为审核通过后），后台已打开的相关页面会自动热更新至新版本，同时重置组件内部状态；公开站点需刷新后生效。
