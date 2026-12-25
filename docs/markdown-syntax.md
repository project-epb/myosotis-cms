# 正文语法

正文是 CommonMark + GFM（表格、删除线、任务列表、自动链接），加上 [remark-directive](https://github.com/remarkjs/remark-directive) 指令。指令有三种形态：行内 `:name[文字]{属性}`、独占一行 `::name{属性}`、容器 `:::name … :::`。容器嵌套时外层多加一个冒号。

## 链接与引用

| 写法 | 效果 |
|---|---|
| `:page{#<id>}` | 页面提及，显示目标页面当前的标题；目标删除后显示红链。编辑器里输入 `[[` 可以搜索插入 |
| `:page[自定义文字]{#<id>}` | 用自定义文字链接到页面 |
| `[自定义文字](page:<id>)` | 同上，标准 markdown 链接写法 |
| `![说明](file:<id>)` | 上传的图片；粘贴或拖入图片会自动上传并插入 |
| `[文件名](file:<id>)` | 上传的其他文件，点击下载 |
| `::view{#<视图 id>}` | 嵌入集合视图（表格或画廊），所有嵌入共享同一个视图定义 |

## 文字样式

| 写法 | 效果 |
|---|---|
| `:span[文字]{.c-red}` | 文字颜色：`gray` `brown` `orange` `yellow` `green` `teal` `blue` `purple` `pink` `red` |
| `:span[文字]{.bg-yellow}` | 背景色，颜色同上；可与文字颜色叠加：`{.c-teal .bg-purple}` |
| `:span[文字]{.my-tag}` | 自己起的 class，配合[样式页](#样式页css)使用 |
| `<u>文字</u>` | 下划线 |
| `:emoji[名字]{src="file:<id>"}` | 自定义表情（行内小图） |

另外允许少量 HTML：`ruby` 注音、`details`/`summary`、`kbd`、`sup`/`sub`、`mark`。

```myo
正文里标注脚注[^1]，名字也可以是文字[^说明]。

[^1]: 脚注定义写在任意位置，统一显示在正文末尾。
[^说明]: 编号按正文中出现的顺序。
```

## 块

编辑器工具栏的「插入」菜单可以直接插入下面这些块。下面每个示例左边是写法，右边是效果。

```myo
文字可以有 :span[颜色]{.c-red}、:span[背景]{.bg-yellow}，也可以 :span[叠加]{.c-teal .bg-purple}。
```

```myo
:::callout{icon="💡" color="gray_background"}
标注内容；icon 也可以是 file:<id> 或图片地址
:::
```

```markdown
:::div{.card}
包住任意内容并挂上 class，外观由样式页决定
:::
```

`:::callout`、`:::toggle`、`:::columns`、`:::column`、`:::tabs`、`:::table` 也能这样加 class：`:::callout{.my-box icon="💡"}`。

```myo
:::toggle[点击展开]
折叠的内容
:::
```

```myo
:::toggle[可折叠的二级标题]{heading=2}
heading 取 1–4
:::
```

```myo
::::columns
:::column{ratio=0.4}
左栏
:::

:::column{ratio=0.6}
右栏
:::
::::
```

```myo
::::tabs
:::tab[标签一]
内容一
:::

:::tab[标签二]
内容二
:::
::::
```

```myo
:::table{row-header=true}
| 名字 | 等级 |
| --- | --- |
| 首列 | 加粗作表头 |
:::
```

```myo
::bookmark{url="https://example.com" title="示例网站" description="书签卡片"}
```

````myo
```mermaid
flowchart LR
  写作 --> 发布
```
````

| 写法 | 效果 |
|---|---|
| `::bookmark{url="…" title="…" description="…"}` | 网页书签卡片 |
| `::video{src="file:<id>"}` | 视频播放器；`src` 也可以是外部地址。上传视频（包括 iOS 的 .mov 录屏）会自动插入这种写法 |
| `::audio{src="file:<id>"}` | 音频播放器 |
| `::embed{src="…"}` | 外部嵌入，目前显示为链接卡片 |
| ```` ```ts title="说明" ```` | 代码块，语法高亮（shiki）；`title` 显示为说明文字 |
| ```` ```mermaid ```` | Mermaid 图表（pele 渲染），失败时保留源码并提示原因 |
| ```` ```math ```` | 公式源码（TeX），目前按代码显示 |
| `::toc` | 目录（暂不支持，显示占位） |
| `::notion{type="…" id="…"}` | 从 Notion 迁入、暂不支持的内容，显示「暂不支持」占位，原始类型和 id 保留 |

## 嵌入页面与模板

任何页面都能嵌进别的页面，并接收参数和一段正文。只做替换，没有条件、循环和表达式；需要逻辑时写 React 组件页面再嵌入。编辑器里输入 `/include` 选择页面，`/component` 新建一个 React 组件子页面并嵌入。

| 写法 | 效果 |
|---|---|
| `::include{#<页面ID> 参数="值"}` | 嵌入任意页面（Markdown 或 React 组件），传入参数 |
| `:::include{#<页面ID> 参数="值"}` … `:::` | 同上，并把包住的 Markdown 作为正文传入 |
| `:include{#<页面ID> 参数="值"}`、`:include[文字]{#<页面ID>}` | 在一行文字中间嵌入：Markdown 页面只能有一段文字，嵌入的是这段文字；React 组件页面以方括号里的文字为 children |
| `:param[参数名]` | 模板中：传入的参数，按文字显示；没传时为空 |
| `:param[参数名]{default="…"}` | 没传时用默认值 |
| `:param[参数名]{type="number" role="textarea" options="a\|b" description="…"}` | 只给编辑器的参数面板看：数字输入框、多行文本框、下拉选项、说明；不影响渲染。写在任意一处即可 |
| `:prop[属性名]`、`:prop[属性名]{default="…"}` | 正在看的页面自己的属性（它所在集合里的那些），正文和模板里都能用；没填时显示默认值 |
| `::slot` | 模板中（独占一行）：传入的正文 |
| `:::slot` … `:::` | 同上，没传正文时显示包住的默认内容 |

```markdown
## :param[title]

来自 :param[who]{default="匿名"}

:::slot
还没有内容。
:::
```

`:param` 是嵌入时**传进来的**，`:prop` 是**页面自己的**：模板嵌在角色页里，`:prop[生力]` 就是这个角色的生力，不用逐页传。信息框只写一次：

```markdown
| 生力 | 灵力 | 阵营 |
|---|---|---|
| :prop[生力]{default="?"} | :prop[灵力]{default="?"} | :prop[阵营] |
```

关联和链接属性显示为链接，文件属性按图片显示，多个值用「、」隔开；标为内部的属性不显示。

嵌入只认页面 ID。编辑器把嵌入显示成带页面标题的小块，点开可以改参数、换页面。

参数是短的纯文字，里面的 Markdown 和嵌入不解析；要传这些，放进正文。`{…}` 必须写在一行里，参数值要换行时写 `&#10;`（参数面板会代劳），`:param` 按换行显示。

嵌入的页面按读者自己的权限读取：**公开页面要嵌入模板或组件，模板本身也必须公开**，否则访客在那一处只看到「不存在或无权查看」的提示（自己登录后看不出问题）。读不到的、循环嵌入的、超过 6 层或一页展开超过 32 次的，只在那一处显示提示。代码块和行内代码里的这些写法原样显示。

## 样式页（CSS）

「新建 → 样式」，或在空白页面点「创建样式页」，正文就是 CSS。在页面或模板里写 `::include{#<样式页ID>}` 引入：那一处不显示内容，只带来样式；模板引入了，嵌入它的页面自动带上，同一份只加载一次。公开页面引入的样式页也必须公开。

```css
.card {
  padding: 1em;
  background: var(--myo-surface);
  border: 1px solid var(--myo-line);

  .title { color: light-dark(#a33, #f99); }
}
```

- **作用范围**：只作用于引入它的那篇正文，碰不到标题、属性栏和编辑器。`:root` 指正文最外层。`@import` 和 `position: fixed` 会被去掉。
- **优先级**：内置样式 < 全局 CSS < 页面引入的样式，和选择器写得多具体无关。
- **嵌套**：直接支持，不需要 SCSS。把类名收在自己的外层 class 里，就不会和别的样式撞名。
- **亮暗主题**：下面的变量自动跟随；自己配色用 `light-dark(亮, 暗)`。
- **语法错误**：整份不加载，编辑器会指出是哪一行。

| 变量 | 用途 |
|---|---|
| `--myo-paper` `--myo-surface` `--myo-sunken` | 页面底色、浮起的面、凹下的面（代码、标注） |
| `--myo-ink` `--myo-ink-soft` `--myo-muted` | 正文、次要文字、弱化文字 |
| `--myo-line` `--myo-line-strong` | 分隔线、较深的边框 |
| `--myo-accent` `--myo-accent-soft` | 链接与强调色、它的浅底色 |
| `--myo-danger` | 错误与警示 |

**页面样式**：页面右上角「⋯ → 样式…」选一个样式页，套用到「本页及子页面」或「仅本页」，不用在正文里写 `::include`；给集合设了，所有条目都有。上级页面设的会继承下来，近的盖过远的，都盖不过 `::include` 引入的。作用范围同下面的全局 CSS；页面被嵌入别处时不带过去。

**全局 CSS**：工作区所有者在「设置 → 基本」选一个样式页，它就作用于整个公开站点和分享页（这时不限范围，可以给 `body` 换背景，在 `:root` 里改变量给全站换色），在后台仍只作用于正文。能编辑那一页的人，就能改变整个站点的外观。

## React 组件页面

空白页面点「创建 React 组件」，正文就是一个 React 组件的 TSX 源码，默认导出组件。嵌入时的参数和正文作为 props 与 `children` 传入。组件直接运行在页面上，带着读者的登录态，是否运行由实例的 `TSX_MODE` 决定。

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
  return <section><h2>{title}</h2>{data?.rows.map(r => <Card key={r.id} title={r.title} />)}</section>
}
```

用 `interface Props` 声明参数，编辑器里点嵌入块就能按它填表：属性前的注释是说明，`@default` 是默认值提示（实际默认值仍写在解构里），`?` 表示选填，`'a' | 'b'` 是下拉选项，`@role textarea` 是多行文本框。通过指令传入的参数都是文字，当数字用时先 `Number(…)`。

| 可导入 | 内容 |
|---|---|
| `react`、`react-dom`、`react-dom/client` | 所有组件共用的同一个 React |
| `myo:context` | 组件运行的环境：`site` 是站点 `{ name, url }`；`useViewingPage()` 是读者正在看的页面，组件嵌在别的页面里时指最外层那个；`usePage(页面ID)` 是指定的页面。字段见下；`href(页面ID)` 是指向该页面的链接，在后台、公开站点、分享页各自正确 |
| `myo:query` | `query(集合ID)` 构造查询：`.view(视图ID)`、`.where(属性名, 运算符, 值)`、`.sort(属性名, 'asc' \| 'desc')`、`.limit(1–50)`、`.offset(n)`；`await` 得到 `{ total, rows }`，`useQuery(q)` 得到 `{ data, error, loading }`。运算符：`is` `is_not` `contains` `empty` `not_empty` `gt` `lt`；属性名之外还可用 `title`，排序另可用 `created`、`updated` |
| `myo:page/<页面ID>` | 另一个页面作为组件：React 组件页面是它的默认导出；Markdown 页面渲染为正文，`:param` 取 props，`::slot` 放 children |
| `https://…` | 任意 ES 模块地址，如 esm.sh。React 组件库请加 `?external=react,react-dom`，以共用同一个 React |

**页面信息**：`useViewingPage()` 和 `usePage()` 得到的字段：

| 字段 | 内容 |
|---|---|
| `id`、`title`、`slug` | 没有 slug 时为 `null` |
| `icon` | `{ type: 'emoji', value }` 或 `{ type: 'image', url }`，没有时为 `null` |
| `cover`、`description` | 封面图地址、摘要，没有时为 `null` |
| `kind` | `'page'` 或 `'collection'` |
| `contentModel` | `'markdown'`、`'tsx'` 或 `'css'` |
| `createdAt`、`updatedAt` | 毫秒时间戳 |
| `properties` | 按属性名取值。文字、链接是字符串（提及的页面显示为标题），数字是数字，勾选是 `true` / `false`，单选是选项名，多选是选项名数组，日期是 `{ start, end? }`，关联是 `[{ id, title, slug }]`，文件是 `[{ id, url, name, mime, size }]` |

- **没填的属性不在 `properties` 里**，内部属性也不在，所以默认值直接写在解构里。不在集合里的页面，`properties` 是 `{}`。
- **`usePage` 没读到数据时，组件自动显示占位**，不用判断 loading。页面不存在、无权查看或 ID 为空时，得到一个 `id` 为 `''`、`properties` 为 `{}` 的页面。
- **一次读几页写 `usePage([ID1, ID2])`**，按顺序得到数组。连写几个 `usePage` 要一个读完才读下一个，数组是同时读的。要读一整个集合，用 `useQuery`。

在组件自己的页面上，正在看的就是组件页。要看它嵌到别处的样子，点预览上方的「换个页面」，选一个页面来模拟。

```tsx
import { usePage, useViewingPage } from 'myo:context'

export default function Compare() {
  const { title, properties: { 生力 = 0, 宿敌 } } = useViewingPage()
  const rival = usePage(宿敌?.[0]?.id)
  return <p>{title} {生力} : {rival.properties.生力 ?? '?'} {rival.title}</p>
}
```

**写通用的组件**：不把属性名写死，让嵌入的人传属性名，组件自己去取值，同一个组件就能用在不同的集合里：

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

嵌入时写 `::include{#<组件ID> keys="血量,攻击,防御"}`。集合里的属性改名后，`keys` 要跟着改。

**写组件的规矩**

- **副作用放进 `useEffect`，并返回清理函数**：定时器、事件监听、订阅、请求都是。模块顶层（组件外面）只放常量、类型和函数，不做事：组件随时会被卸载重挂，顶层的 `setInterval`、`addEventListener` 没人能停下来。
- **只管自己那一块**：不改组件以外的 DOM，不给 `body` 或全局标签写样式。需要碰某个元素时用 `ref`，不用 `document.querySelector`。
- **数据不写死**：集合里有的就用 `useQuery` 查，并处理 `loading` 和 `error`，查询失败时不能整块空白。
- **颜色用 `--myo-*` 变量**（见样式页一节），亮色和暗色主题下才都看得清。
- **页面链接用 `href(页面ID)`**，不自己拼地址。
- **外部模块写明版本号**，如 `https://esm.sh/dayjs@1.11.13`，免得哪天自己变了。
- **源码是公开的**：能看到组件的人就能看到源码，不写密钥。

```tsx
useEffect(() => {
  const timer = setInterval(tick, 1000)
  const abort = new AbortController()
  window.addEventListener('resize', measure, { signal: abort.signal })
  fetch(url, { signal: abort.signal }).then(r => r.json()).then(setData).catch(e => { if (!abort.signal.aborted) setError(e) })
  return () => { clearInterval(timer); abort.abort() }
}, [url])
```

后台开着的页面会在组件保存（审核模式下是通过审核）后换上新版本，组件的状态随之重置；公开站点刷新后更新。
