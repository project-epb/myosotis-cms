# 页面即组件

Notion 的组织方式（无限子页面、Collection、嵌入视图、多端同步），Astro 的组件化思路，MediaWiki 的「任何页面都能嵌入」。内容在浏览器里随时编辑，改完即生效，不经过构建和部署。

本文档是方向，不是实现细节；具体做法写进各阶段的 spec。

## 页面

- 每个页面都是组件：接收参数和一段正文（children），输出内容。被嵌入、被导入时，调用方不区分页面的写法。
- 内容模型存在页面属性 `sys.contentModel`，与 `kind`（page / collection）无关：
  - `markdown`（默认）：现有的 Markdown 方言（CommonMark + GFM + directive）。不执行代码，没有条件、循环和表达式。
  - `tsx`：React 组件，负责逻辑与交互，定位相当于 MediaWiki 的 Lua Module。
- 普通作者只写 Markdown，不会接触到任何代码概念。旧笔记不含新指令，渲染结果不变。

## Markdown 中的组合

| 写法 | 作用 |
| --- | --- |
| `::include{#页面ID title="本周推荐"}` | 嵌入任意页面（Markdown 或 TSX），传参数 |
| `:::include{#页面ID}` … `:::` | 嵌入并传入一段 Markdown 正文 |
| `:param[title]` | 模板中取参数，行内 |
| `:param[title]{default="…"}` | 带默认值的参数 |
| `:prop[生力]`、`:prop[生力]{default="…"}` | 正在看的页面自己的属性，行内 |
| `::slot` | 模板中放置传入的正文，独占一行 |
| `:::slot` … `:::` | 同上，没传正文时显示包住的默认内容 |

- `:param`、`:prop` 必须带 `[名字]`，`::slot` 必须独占一行；其余写法沿用现有规则，不认识的指令原样显示。
- 只做替换，不做逻辑。需要判断、循环、读数据时写 TSX 页面再嵌入。
- myo 在服务端展开嵌入：按读者权限读取被嵌入页面，检测循环，限制嵌套深度和展开总数。`?ast=1`、`?html=1`、公开站点、MCP 得到的都是展开后的结果；`?expand=0` 取原文。epb-universe 无需改动即可渲染 Markdown 之间的组合。
- TSX 嵌入在展开结果中保留为组件节点，由读取方挂载。
- 参数未传且无默认值时：嵌入时为空；单独查看模板页时，后台显示参数名标签。

## TSX

- 默认导出 React 组件。参数和 children 通过 React props 传入。
- 对作者提供的是 React API（`import { useState } from 'react'`）。实际运行时由 import map 映射，可以是 React 或 `preact/compat`，更换时作者的代码不变。
- `import X from 'myo:page/<页面ID>'` 导入任意页面。导入的 Markdown 页面也是组件，`:param` 和 `::slot` 由传入的 props 和 children 填充，`:prop` 仍取正在看的页面。
- 虚拟模块提供全局只读上下文：

| 模块 | 内容 |
| --- | --- |
| `myo:context` | 组件运行的环境：站点名与地址、读者正在看的页面（`useViewingPage()`，嵌入时指外层页面，同 Hugo 的 `.Page`）、任意页面（`usePage(id)`）、指向页面的链接；同 Astro 的 `context` |
| `myo:query` | 查询集合：筛选、排序、分页在服务端按读者权限执行，只返回需要的行 |

- `import.meta.page` 保留给组件自身所在的页面，暂不实现。
- 读数据走 `myo:query`，不直接用登录 cookie 请求 API。执行环境日后可以更换，作者代码不变。
- 组件直接挂载在页面上，不隔离样式：第三方库常在 `document.head` 注入样式。被样式弄坏时用安全模式恢复。
- Markdown 中不能内联 TSX。编辑器的 `/component` 在当前页下新建 TSX 子页，并在光标处插入 `::include`；只在一处使用的组件挂在使用它的页面下面。

## 执行与信任

TSX 编译为 ES 模块，原地挂载在页面上，与后台同源执行；可导入 URL 模块（如 esm.sh），可任意 fetch。它能以读者的登录态做任何事。

`TSX_MODE` 决定哪个版本生效。默认取环境变量，实例 owner 可在实例设置中覆盖，数据库中的值优先：

| 值 | 行为 |
| --- | --- |
| `off` | TSX 页面不运行，只显示源码和「此实例未启用 TSX」 |
| `review` | 运行最后一个过审的版本；从未过审的页面不运行 |
| `dangerously-full-access` | 最新保存的版本立即生效，包括 agent 写的 |

- 开关属于实例，不在工作空间设置中：TSX 与后台同源，影响整个实例。
- 在实例设置中修改 `TSX_MODE` 是高风险操作：服务端要求几分钟内重新验证过身份，账号有 Passkey 时必须用 Passkey 验证。
- 审核权只属于实例 owner（同 MediaWiki 的 `interface-admin`），工作空间 owner 没有。
- `review` 下，实例 owner 在编辑器里保存（修订来源 `web`）即为过审；agent（`agent:<token 名>`）、工作空间 owner 和成员的修订都待审，实例 owner 看过源码和 diff 后通过。
- 待审版本只在审核者的编辑器里手动点运行时执行。
- 每个页面独立审核：A 导入 B 时，用的是 B 最后一个过审的版本。
- Markdown 页面不执行代码，不需要审核。

### 安全模式

用于救回被用户代码弄坏的页面，同 MediaWiki 的 `?safemode=1`。

- 访问时带上 `?safemode=1` 即进入安全模式，状态存在 `localStorage`，直到点击顶部横幅的「退出」。
- 安全模式下不执行任何用户提供的代码和样式。TSX 是其中之一；以后新增的同类能力都必须遵守这一规则。正文照常由服务端渲染，可以阅读、编辑、回滚。
- 横幅属于 myo 自身的界面，不受用户代码影响。
- 环境变量 `SAFE_MODE=true` 让整个实例进入安全模式，不能在实例设置中覆盖，优先于 `TSX_MODE` 的任何取值。服务端不再下发任何用户代码，不依赖浏览器中的标记。用于登录态被盗、实例设置被改后的紧急处置。
- `dangerously-full-access` 下，恶意代码可以注册常驻的 Service Worker，`localStorage` 中的开关挡不住它。服务端拒绝所有注册 Service Worker 的请求（带 `Service-Worker: script` 请求头），进入安全模式时注销已有的 Service Worker。

## 后续阶段

- 服务端渲染：在 Cloudflare Dynamic Workers 中渲染 TSX 的首帧，浏览器端再接管交互；渲染失败的组件退回浏览器渲染；声明为静态的组件只输出 HTML，不发 JS。
- 表单：collection 设置「接受提交」，限定只能新建行、只能写指定的列，并限频；TSX 只调用提交接口，权限由 collection 决定。组件用内置函数新建条目、修改页面（如 `createPage`、`updatePage`），不自己拼请求；表单的字段由属性定义生成（见「待定」）。登录的成员按自己的权限写入，访客只能走「接受提交」。
- 多租户：公开站点与后台分到不同的源（独立域名，每个工作空间一个子域名，域名登记进 Public Suffix List）。后台不直接执行 TSX，预览用加载站点源的 iframe。
- 站点 layout：工作空间指定站点根页面，其下按约定命名的页面控制公开站点的渲染。
- TSX 编辑器换成 modern-monaco（VS Code 同款）加完整的 TypeScript 语言服务：类型检查、补全、跳转、悬停。`myo:*` 模块提供类型声明；被导入的页面按其参数（`interface Props`、`:param`）生成声明，`'myo:page/` 后可从页面搜索补全，`<Card />` 悬停可见来源页面与参数。
- 组件导入样式页：`import 'myo:page/<样式页ID>'` 加载样式，类名保持原样（见 specs/2026-12-24-css-pages.md）。

## 待定

- 具名插槽，写法同 Web Components：模板里用 `::slot{name="footer"}` 放置，嵌入时给任意容器加 `slot="footer"` 属性传入（如 `:::callout{slot="footer"}`），没加的进默认插槽。只想分组时写 `:::div{slot="footer"}`，没有 class 的外层不渲染。转交自己收到的内容，就在带 `slot` 的容器里放 `::slot{name="footer"}`。TSX 组件如何接收未定。
- 组件读取属性定义：单独的 Hook，参数是集合 ID，得到 `[{ id, name, type, options? }]`，名字未定（如 `usePropertyDefs`）。定义属于集合，新建条目的表单还没有页面可读，所以不做成 `usePage` 的选项。用于表单，以及列出所有属性的通用信息框；后者还需要页面信息带上所在集合的 ID。
- 属性的「不在页面上显示」开关：信息卡不列出，`:prop` 和组件仍能取值。只管显示，不管保密，保密用「内部」。
- `:prop` 取系统字段，如 `:prop[sys.title]`、`:prop[sys.created_at]`，由服务端直接输出文字。日期的默认格式未定。
- 组件预览可以填参数；Markdown 模板页也能选一个页面来预览 `:prop`。
