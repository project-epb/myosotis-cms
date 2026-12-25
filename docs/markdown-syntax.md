# 正文语法

正文采用 CommonMark 与 GFM（支持表格、删除线、任务列表与自动链接），并基于 [remark-directive](https://github.com/remarkjs/remark-directive) 扩展了指令语法。指令分为三种形态：行内 `:name[文本]{属性}`、单行块 `::name{属性}`、容器 `:::name … :::`（嵌套时外层增加一个冒号，如 `::::`）。

折叠起来的部分是写代码时查的细节，平时写作用不到。

## 链接与引用

| 语法 | 说明 |
| --- | --- |
| `:page{#<id>}` | 页面提及，自动显示目标页面当前标题；目标被删除时显示为失效红链。在编辑器中输入 `[[` 可搜索并插入 |
| `:page[自定义文本]{#<id>}` | 使用自定义文本链接至指定页面 |
| `[自定义文本](page:<id>)` | 同上，标准 Markdown 链接语法 |
| `![说明](file:<id>)` | 插入已上传的图片；粘贴或拖入图片时会自动上传并生成此语法 |
| `[文件名](file:<id>)` | 插入已上传的附件，点击即可下载 |
| `::view{#<视图 ID>}` | 嵌入集合视图（表格、画廊或看板）；多处嵌入共享同一视图配置 |

正文、集合成员的文本属性和白板里提到的页面，都会出现在对方的反向链接和关系图中。在文本属性里，冒号前的文字就是关系的名称：写「哥哥：`:page{#<id>}`」，关系图的连线上会标出「哥哥」。

## 文字样式

| 语法 | 说明 |
| --- | --- |
| `:span[文本]{.c-red}` | 文字颜色，可选：`gray` `brown` `orange` `yellow` `green` `teal` `blue` `purple` `pink` `red` |
| `:span[文本]{.bg-yellow}` | 背景颜色，色板同上；可与文字颜色叠加，如 `{.c-teal .bg-purple}` |
| `:span[文本]{.my-tag}` | 自定义类名，配合[样式页](#样式页css)使用 |
| `<u>文本</u>` | 下划线 |
| `:emoji[名称]{src="file:<id>"}` | 自定义行内表情（小图标） |

另支持少量内联 HTML 标签：`ruby`（注音）、`details` / `summary`、`kbd`、`sup` / `sub`、`mark`。

```myo
文字可以有 :span[颜色]{.c-red}、:span[背景]{.bg-yellow}，也可以 :span[叠加]{.c-teal .bg-purple}。
```

```myo
正文中标注脚注[^1]，标识也可以是文字[^说明]。

[^1]: 脚注定义可写在任意位置，渲染时统一归集至正文末尾。
[^说明]: 脚注编号按正文中首次出现的顺序自动排列。
```

## 块

以下内容块均可从编辑器工具栏的「插入」菜单直接插入。示例左侧为源码，右侧为渲染效果。

```myo
:::callout{icon="💡" color="gray_background"}
标注内容；icon 也支持 file:<id> 或外部图片地址
:::
```

```markdown
:::div{.card}
包裹任意内容并附加自定义 class，具体外观由样式页控制
:::
```

`:::callout`、`:::toggle`、`:::columns`、`:::column`、`:::tabs`、`:::table` 均支持以同样方式附加自定义 class，例如 `:::callout{.my-box icon="💡"}`。

```myo
:::toggle[点击展开]
折叠的内容
:::
```

```myo
:::toggle[可折叠的二级标题]{heading=2}
heading 取值范围为 1–4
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

| 语法 | 说明 |
| --- | --- |
| `::bookmark{url="…" title="…" description="…"}` | 网页书签卡片 |
| `::video{src="file:<id>"}` | 视频播放器，也支持外部地址。上传视频（含 iOS `.mov` 录屏）时会自动生成此语法 |
| `::audio{src="file:<id>"}` | 音频播放器 |
| `::embed{src="…"}` | 外部资源嵌入（当前渲染为链接卡片） |
| ```` ```ts title="说明" ```` | 代码块，采用 Shiki 语法高亮；`title` 显示为标题栏说明 |
| ```` ```mermaid ```` | Mermaid 图表（由 pele 渲染）；语法出错时保留源码并提示错误原因 |
| ```` ```math ```` | TeX 公式源码（当前按代码块显示） |
| `::toc` | 目录（暂未支持，显示占位提示） |
| `::notion{type="…" id="…"}` | 从 Notion 迁移但暂不支持的块，显示「暂不支持」占位，并保留原始 `type` 与 `id` |

## 嵌入页面与模板

任意页面均可嵌入至其他页面，并传入参数与一段正文。模板语法仅执行内容替换，不包含条件判断、循环或表达式；如需逻辑处理，请创建 React 组件页面后嵌入。

在编辑器中输入 `/include` 可选择并嵌入已有页面，输入 `/component` 可新建一个 React 组件子页面并自动嵌入。

| 语法 | 说明 |
| --- | --- |
| `::include{#<页面 ID> 参数="值"}` | 嵌入指定页面（Markdown 或 React 组件）并传入参数 |
| `:::include{#<页面 ID> 参数="值"}` … `:::` | 同上，同时将容器内的 Markdown 作为正文传入 |
| `:include{#<页面 ID> 参数="值"}`、`:include[文本]{#<页面 ID>}` | 行内嵌入：目标为 Markdown 页面时须仅含单段文本；目标为 React 组件页面时，方括号内容作为 `children` 传入 |
| `:param[参数名]` | 在模板中读取传入的参数并按纯文本渲染；未传入时为空 |
| `:param[参数名]{default="…"}` | 未传入参数时使用指定的默认值 |
| `:param[参数名]{type="number" role="textarea" options="a\|b" description="…"}` | 声明编辑器参数面板的表单控件（数字输入、多行文本、下拉选项与说明），不影响最终渲染；在模板中任意一处声明即可 |
| `:prop[属性名]`、`:prop[属性名]{default="…"}` | 读取当前浏览页面所属集合的属性值，正文与模板中均可使用；未填写时显示默认值 |
| `::slot` | 在模板中插入传入的正文（独占一行） |
| `:::slot` … `:::` | 同上，未传入正文时回退显示容器内的默认内容 |

```markdown
## :param[title]

来自 :param[who]{default="匿名"}

:::slot
还没有内容。
:::
```

### `:param` 与 `:prop` 的区别

`:param` 读取嵌入时**外部传入**的参数，`:prop` 读取**当前页面自身**的属性。例如将信息框模板嵌入角色页后，`:prop[生力]` 会自动取该角色的「生力」属性，无需逐页传参：

```markdown
| 生力 | 灵力 | 阵营 |
| --- | --- | --- |
| :prop[生力]{default="?"} | :prop[灵力]{default="?"} | :prop[阵营] |
```

`:prop` 渲染规则：关联与链接属性显示为链接，文件属性按图片渲染，多值以顿号「、」分隔；标记为内部的属性不予显示。

### 使用约定与限制

- **权限校验**：被嵌入的页面按当前读者的权限实时读取。**公开页面若嵌入了模板或组件，被嵌入的页面也必须设为公开**，否则访客在该位置仅能看到「不存在或无权查看」提示（作者处于登录状态时不会触发此提示）。

<details>
<summary>引用方式、参数格式与展开上限</summary>

- **按 ID 引用**：嵌入指令仅识别页面 ID。在编辑器中会渲染为带标题的交互卡片，点击即可修改参数或更换目标页面。
- **参数格式**：参数仅支持短纯文本，其中的 Markdown 语法与嵌入指令不会被解析；如需传入富文本，请改用正文插槽（`::slot`）。`{…}` 属性块须写在同一行内；参数值换行可使用 `&#10;`（通过参数面板输入时会自动转义），`:param` 渲染时保留换行。
- **安全限制**：目标不可访问、发生循环嵌入、嵌套深度超过 6 层，或单页累计展开超过 32 次时，仅在对应位置显示提示，不影响页面其余部分。代码块与行内代码中的指令语法原样显示，不会触发解析。

</details>

## 样式页（CSS）

通过「新建 → 样式」或在空白页点击「创建样式页」即可创建 CSS 样式页。在页面或模板正文中使用 `::include{#<样式页 ID>}` 引入样式页：该指令不渲染任何可见内容，仅注入样式；若由模板引入，所有使用该模板的页面都会自动生效，同一样式页在单页内仅加载一次。公开页面引入的样式页同样必须设为公开。

```css
.card {
  padding: 1em;
  background: var(--myo-surface);
  border: 1px solid var(--myo-line);

  .title { color: light-dark(#a33, #f99); }
}
```

- **作用域隔离**：仅作用于引入该样式的正文区域，不影响页面标题、属性栏与编辑器界面；`:root` 指向正文最外层容器。`@import` 与 `position: fixed` 会被自动移除。
- **层叠优先级**：内置样式 < 全局 CSS < 页面引入样式，不受选择器权重影响。
- **原生嵌套**：直接支持 CSS 嵌套语法，无需 SCSS。建议将自定义类名收敛在专属外层 class 下，避免命名冲突。
- **亮暗主题适配**：使用下方内置 CSS 变量可自动跟随主题；自定义配色请使用 `light-dark(亮色值, 暗色值)`。
- **错误处理**：存在语法错误时，整份样式跳过加载，编辑器会标出报错行号。

| 变量 | 用途 |
| --- | --- |
| `--myo-paper` `--myo-surface` `--myo-sunken` | 页面底色、浮起表面色、下凹表面色（代码块、标注等） |
| `--myo-ink` `--myo-ink-soft` `--myo-muted` | 主正文、次级文本、弱化文本 |
| `--myo-line` `--myo-line-strong` | 常规分隔线、深色边框 |
| `--myo-accent` `--myo-accent-soft` | 链接与强调色、强调色浅背景 |
| `--myo-danger` | 错误与警示色 |

### 页面样式与全局 CSS

- **页面样式**：在页面右上角「⋯ → 样式…」中绑定样式页，可选择应用于「仅本页」或「本页及子页面」，无需在正文手写 `::include`；绑定至集合时自动作用于全部条目。上级样式向下继承、就近覆盖，但优先级均低于正文内 `::include` 引入的样式。其作用域规则与下方全局 CSS 一致，且页面被嵌入他处时不会随正文带出。
- **全局 CSS**：工作区所有者可在「设置 → 基本」中指定全局样式页。在公开站点与分享页中，全局 CSS 不受正文作用域限制（可修改 `body` 背景或在 `:root` 中覆写主题变量）；在后台管理界面中仍仅作用于正文区域。拥有该样式页编辑权限的成员均可修改全站外观。

## 白板页面

白板是一张可以自由摆放卡片、用线连接的画布，适合整理人物关系、线索和结构。从「新建 → 白板」创建，可以放便签、页面、集合视图、图片、网址和分组。

- 页面卡片和便签里提到的页面会出现在对方的反向链接中。搜索能找到便签、连线文字和分组名称。
- 白板不能用 `::include` 嵌入其他页面，请改为链接到它。
- 公开白板上的页面卡片按读者的权限显示：目标页面没有公开时，访客只会看到「不存在或无权查看」。

<details>
<summary>白板的正文格式，以及通过 MCP 或 API 修改</summary>

通过 MCP 或 API 创建白板时，把 `content_model` 设为 `canvas`。

白板的正文不是 Markdown，而是**每行一个 JSON 对象**，每个对象是一张卡片（节点）或一条连线，字段遵循 [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/)。一行里不能换行，文字中的换行写成 `\n`；行与行之间没有逗号，外面也没有 `[` `]`。

```json
{"id":"g1","type":"group","x":-40,"y":-40,"width":680,"height":220,"label":"林家","color":"4"}
{"id":"xia","type":"file","x":0,"y":0,"width":240,"height":140,"file":"page:<页面 ID>"}
{"id":"qiu","type":"file","x":360,"y":0,"width":240,"height":140,"file":"page:<页面 ID>"}
{"id":"clue","type":"text","x":0,"y":260,"width":240,"height":120,"text":"## 线索\n船票的日期对不上"}
{"id":"e1","fromNode":"xia","toNode":"qiu","label":"兄妹","toEnd":"none"}
{"id":"e2","fromNode":"clue","toNode":"xia","color":"1"}
```

### 卡片

每张卡片都要有 `id`、`type`、`x`、`y`、`width`、`height`。坐标是卡片**左上角**的位置，单位为像素，x 向右、y **向下**增大，可以是负数。

| 类型 | 写法 | 显示 |
| --- | --- | --- |
| 便签 | `"type":"text","text":"…"` | 便签文字，支持本文档介绍的正文语法，如 `:page{#<id>}` |
| 页面 | `"type":"file","file":"page:<页面 ID>"` | 页面的图标、标题、封面和摘要，点开进入该页面 |
| 集合视图 | `"type":"file","file":"view:<视图 ID>"` | 集合的一个视图；公开站点上只有名称和链接 |
| 图片 | `"type":"file","file":"file:<文件 ID>"` | 已上传的图片 |
| 网址 | `"type":"link","url":"https://…"` | 指向外部网站的链接 |
| 分组 | `"type":"group","label":"…"` | 其他卡片背后的一块底色，`label` 可省略 |

### 连线

连线要有 `id`、`fromNode` 和 `toNode`（两端卡片的 `id`，也可以是分组），其余字段都可以省略：

| 字段 | 取值 |
| --- | --- |
| `label` | 线上的文字，写明两者的关系，建议十个字以内 |
| `fromSide`、`toSide` | 从卡片的哪条边连出、连入：`top` `right` `bottom` `left`；省略时自动选择 |
| `fromEnd`、`toEnd` | 该端是否有箭头：`arrow` 或 `none`。默认只有终点有箭头；相互的关系写 `"toEnd":"none"` |

卡片和连线都可以有 `color`：`"1"` 红、`"2"` 橙、`"3"` 黄、`"4"` 绿、`"5"` 青、`"6"` 紫，或 `"#rrggbb"`。数字也要加引号。

### 规则

- `id` 自己取，在一张白板里不能重复。同一个 `id` 出现多次时，只有最后一行有效。
- 连线的一端指向不存在的卡片时，这条线不显示。
- 读不懂的行不会显示，但会留在正文里，改好后就能恢复；其他软件写入的额外字段也会保留。

### 摆放卡片

坐标需要自己计算。按网格摆放最省事，也不会重叠：

1. **先定尺寸**：便签宽 240–320；高约为 30 + 26 × 行数，宽 240 时每行约 14 个汉字，标题多算一行。放不下的文字要在卡片里滚动才能看到。页面卡片 240 × 80，有封面时 240 × 200。集合视图 240 × 60。图片按原图的宽高比。
2. **再定间距**：卡片之间横向留 120 以上，给连线和文字留出位置；纵向留 80 以上。列距 = 最宽的卡片 + 120，行距 = 最高的卡片 + 80。
3. **算坐标**：第 c 列、第 r 行（从 0 开始）为 `x = c × 列距`，`y = r × 行距`。例如 240 × 140 的卡片，列距 360、行距 220。
4. **检查重叠**：两张卡片满足 `a.x + a.width <= b.x`、`b.x + b.width <= a.x`、`a.y + a.height <= b.y`、`b.y + b.height <= a.y` 中任意一条，就没有重叠。分组例外，它本来就垫在卡片下面。
5. **包住分组**：分组四周比里面的卡片各多出 40。分组名称显示在上边框外侧，上方再空出 40。

有连线的卡片放在相邻的格子里，让线不从别的卡片背后穿过；有先后或上下级关系时，从左到右或从上到下排列。

### 通过 MCP 或 API 修改

用 `update_pages` 的 `edits` 按**整行**替换，不要重写整个正文，这样不会影响别人正在进行的修改：

- **修改**：`old_text` 取这一项的整行，`new_text` 写新的整行，其他字段原样保留。
- **添加**：`old_text` 取任意一行，`new_text` 写这一行加上 `\n` 和新的一行。添加前先读一遍正文，找到空位，并确认 `id` 没有用过。
- **删除**：`old_text` 取整行，`new_text` 留空。删除卡片时，把连着它的线也删掉。

空白板没有可以替换的文字，用 `markdown` 写入整个正文。整篇写入时会检查每一行，有错时不保存，并指出是第几行；也可以直接给出一份完整的 `.canvas` 文档，保存时会转成每行一项。用 `edits` 修改后，如果 `read_page` 返回了 `unreadable_lines`，说明这些行写坏了，需要修好。

</details>

## React 组件页面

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
  return <section><h2>{title}</h2>{data?.rows.map(r => <Card key={r.id} title={r.title} />)}</section>
}
```

使用 `interface Props` 声明组件参数后，点击编辑器中的嵌入块即可按定义自动生成属性表单：

- 属性前的 JSDoc 注释作为字段说明
- `@default` 提供默认值提示（实际默认值仍需写在解构参数中）
- `?` 标记为可选参数
- 字符串字面量联合类型（如 `'a' | 'b'`）渲染为下拉选项
- `@role textarea` 渲染为多行文本框

通过指令传入的参数均为字符串，作为数值使用时需自行转换（如 `Number(…)`）。

组件保存后（开启审核模式时为审核通过后），后台已打开的相关页面会自动热更新至新版本，同时重置组件内部状态；公开站点需刷新后生效。

<details>
<summary>可导入模块与页面对象字段</summary>

### 可导入模块

| 导入路径 | 说明 |
| --- | --- |
| `react`、`react-dom`、`react-dom/client` | 所有组件共享同一份 React 运行时实例 |
| `myo:context` | 运行时上下文：`site` 为站点信息 `{ name, url }`；`useViewingPage()` 获取当前浏览页面（嵌套时指向最外层页面）；`usePage(页面 ID)` 获取指定页面；`href(页面 ID)` 生成指向目标页面的链接，自动适配后台、公开站点与分享页 |
| `myo:query` | 集合查询构造器 `query(集合 ID)`，支持 `.view(视图 ID)`、`.where(属性名, 运算符, 值)`、`.sort(属性名, 'asc' \| 'desc')`、`.limit(1–50)`、`.offset(n)`。`await` 返回 `{ total, rows }`，`useQuery(q)` 返回 `{ data, error, loading }`。可用运算符：`is` `is_not` `contains` `empty` `not_empty` `gt` `lt`；属性名之外还支持 `title`，排序另支持 `created`、`updated` |
| `myo:page/<页面 ID>` | 将其他页面作为组件导入：React 组件页导出其默认组件；Markdown 页面渲染为正文组件，`props` 映射到 `:param`，`children` 映射到 `::slot` |
| `https://…` | 任意 ES 模块 URL（如 esm.sh）。引入 React 组件库时请附加 `?external=react,react-dom`，确保共享同一份 React 实例 |

### 页面对象字段

`useViewingPage()` 与 `usePage()` 返回的对象包含以下字段：

| 字段 | 说明 |
| --- | --- |
| `id`、`title`、`slug` | 页面标识、标题与路径别名（无 `slug` 时为 `null`） |
| `icon` | `{ type: 'emoji', value }` 或 `{ type: 'image', url }`，未设置时为 `null` |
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

</details>

<details>
<summary>编写可复用组件与最佳实践</summary>

### 编写可复用组件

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

### 最佳实践

组件直接运行在宿主页面中，遵循以下实践可避免内存泄漏、样式污染与安全问题：

- **副作用放入 `useEffect` 并返回清理函数**：定时器、事件监听、订阅与网络请求应置于 `useEffect` 中，并在返回函数里释放资源。模块顶层只放常量、类型与纯函数——组件随时可能卸载重挂，顶层的 `setInterval`、`addEventListener` 无法被回收。
- **保持 DOM 与样式隔离**：不要修改组件边界外的 DOM，也不要向 `body` 或全局标签注入样式。操作自身节点请使用 `ref`，不要使用 `document.querySelector`。
- **避免硬编码数据**：集合中已有的数据应通过 `useQuery` 查询，并处理 `loading` 与 `error` 状态，避免查询失败时整块空白。
- **使用主题变量配色**：颜色优先选用 `--myo-*` 变量（参见[样式页（CSS）](#样式页css)），确保亮暗主题下均清晰可读。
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

</details>
