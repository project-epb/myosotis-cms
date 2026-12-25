# 页面即组件：Phase 1

## Goal
任何页面都能被别的页面嵌入、当模板传参；想要复杂交互时写 React（TSX）页面，像 MediaWiki 的 Lua Module 一样被 Markdown 调用。方向见 [vision](../vision.md)，本文是第一阶段的落地范围。

## Scope
- In：Markdown 的嵌入与模板指令及其服务端/后台展开；TSX 页面的编辑、编译、运行；虚拟模块 `myo:context`、`myo:query`、`myo:page/<ID>`；`TSX_MODE` 与审核；安全模式。
- Out：TSX 服务端渲染、表单提交、站点 layout、多租户源隔离、具名插槽、`import.meta.page`、epb-universe 的改动（另开 PR）。

## Decisions

### 内容模型
1. 页面属性 `sys.contentModel` 取 `markdown`（缺省）或 `tsx`。TSX 页面的正文槽位存源码，沿用 Yjs 协作与修订。集合（`kind = collection`）不能是 `tsx`。
   页面表镜像一列 `content_model`，页面树、搜索结果据此把没有自定义图标的 TSX 页面显示为拼图图标（侧栏、首页、子页面列表、页面选择器、提及）。标题不加 `.tsx` 之类的后缀。
   全文搜索不收 TSX 页面的源码，只收标题、description 和文本属性：搜索结果不出现代码，组件仍能按名字和描述找到。
   Why：内容模型管正文怎么解释，与 `kind` 管的结构无关；复用修订就不必另造存储。组件要在列表里一眼认出，标题仍是给人读的名字。

### Markdown 的嵌入与模板
2. 语法：
   - `::include{#页面ID 参数="值"}` 嵌入任意页面（Markdown 或 TSX）并传参。
   - `:::include{#页面ID 参数="值"}` … `:::` 同时传入一段 Markdown 正文。
   - `:include{#页面ID 参数="值"}`、`:include[文字]{#页面ID}` 在行内嵌入：Markdown 页面须只有一段文字，展开为这段文字的行内内容，否则该处显示行内提示；TSX 页面以方括号里的文字为 children。
   - `:param[参数名]`、`:param[参数名]{default="…"}` 在模板中取参数；`::slot` 独占一行，放传入的正文；`:::slot` … `:::` 包住默认内容，没传正文（或 `:::include` 里是空的）时显示，按模板自己的参数展开。
   - 页面一律按 ID 引用。
   - 只做替换，没有条件、循环和表达式。参数值一律是字符串，按写下的原样显示：其中的 `:include`、`:param` 和其他 Markdown 都不解析。要传富文本或嵌套嵌入，放进正文。
   Why：沿用已有的 directive 方言，普通文字不会误触发；逻辑交给 TSX，避免 wikitext 式的模板语言。ID 难读的问题由编辑器的可视化解决（见 11），不按 slug 引用：slug 可改名、可转给别的页面，引用会失效或改指。
   Rejected：参数值里展开嵌入——引号套花括号、层层转义，会重蹈 wikitext 模板的覆辙。
3. 展开在解析后的语法树上进行：被嵌入的 Markdown 页面的语法树原地替换 `include` 节点，其中的 `:param` 换成文字、`::slot` 换成传入的正文。参数缺失且无默认值时：嵌入时为空；直接查看模板页时，后台显示参数名标签，公开站点为空。
4. 被嵌入页面按当前读者的权限读取；不可见、不存在、是集合、或超出限制时，该处显示一条提示，其余内容照常。分享链接的凭据只对根页有效，嵌入的页面按匿名读者判断。
5. 限制：嵌套深度 6 层，一次渲染最多展开 32 次、新增 2 万个节点（`::slot` 的每份复制都计入）；按当前路径检测循环，同一页面在不同分支重复嵌入是允许的。组件运行时按页面上的祖先组件检测循环，最多嵌套 6 层。
6. 嵌入 TSX 页面时，展开结果是一个组件节点：语法树中为 `containerDirective`（行内为 `textDirective`）`name="component"`，属性 `id` 和 `props`（JSON 字符串），子节点是传入的正文；HTML 中为带 `data-myo-component`、`data-props` 的 `div`（行内为 `span`），传入的正文渲染在容器里，组件挂载前作为可见的兜底内容。
7. 服务端：CMS 接口的 `html`、`ast` 默认返回展开后的结果，`expand=0` 返回原文；`refs` 包含展开后正文引用的页面与文件。公开站点和分享页沿用同一套展开。后台阅读与编辑预览在浏览器里用同一份展开代码，按需向服务端取被嵌入页面。
   Why：展开结果就是普通的语法树，读取方无需理解模板。

### TSX
8. TSX 页面默认导出 React 组件，参数和传入的正文经 props（`children`）给出。可导入：`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`myo:*` 虚拟模块、`https://` 地址（如 esm.sh）。其他说明符报错。
9. 虚拟模块：
   - `myo:context`：组件运行的环境，同 Astro 的 `context`。`site` 是 `{ name, url }`；`useViewingPage()` 是读者正在看的页面，组件被嵌入时指外层页面（组件自身留给 `import.meta.page`），`usePage(id)` 是指定的页面，见 [2026-12-25-page-properties](2026-12-25-page-properties.md)；`href(页面ID)` 是从当前宿主（后台、公开站点、分享页）指向该页面的链接。
   - `myo:query`：`query(集合ID)` 返回查询构造器（`.view(视图ID)`、`.where(属性名, 运算符, 值)`、`.sort(属性名, 'asc' | 'desc')`、`.limit(n)`、`.offset(n)`），`await` 得到 `{ total, rows }`；`useQuery(q)` 是对应的 Hook，返回 `{ data, error, loading }`。筛选、排序、分页在服务端按读者权限执行，单次最多 50 行；下拉选项按选项名筛选；不能按关联属性筛选（否则能探出不可见页面是否被关联）。行的形状同 CMS 接口的集合成员。
   - `myo:page/<页面ID>`：默认导出该页面作为组件。Markdown 页面渲染为展开后的正文，`:param` 取 props、`::slot` 放 children。
   Why：同 Astro 的虚拟模块、Hugo 的 `.Page`；查询交给服务端，不把整个集合拉到浏览器。
10. 运行：浏览器用按需加载的 Sucrase 把源码编译成 ES 模块，组件直接挂载在页面上，不用 iframe，不隔离样式。React 与 `myo:*` 模块是同一组 ES 模块文件，共用一个 React；宿主页面的 import map 把裸 `react` 指向它，esm.sh 上带 `?external=react` 的库因此共用同一个 React。后台、公开站点、分享页用同一个运行时脚本，只在页面含组件时加载。运行时向服务端取源码时，服务端按 `TSX_MODE` 决定给哪个版本。
    Why：代码可信时，iframe 只带来高度同步、样式割裂等拧巴；样式隔离会挡住在 `document.head` 注入样式的第三方库。
11. 编辑：TSX 页面的编辑区是带语法高亮的源码编辑器，旁边是实时预览。空白页面可选「创建 React 组件」；Markdown 编辑器的 `/component` 在当前页下新建 TSX 子页面并在光标处插入 `::include`，`/include` 选择页面插入 `::include`。
    Markdown 编辑器把 `include` 指令的开头（`::include{…}`、`:include[…]{…}`、`:::include{…}` 那一行）显示成小块：被嵌入页面的图标、标题和已写的参数；找不到时显示为红色。点小块打开参数面板，可改参数、换页面、删除，保存时改写指令原文。参数从被嵌入的页面读出：
    - Markdown 页面：正文语法树中的 `:param[名字]{default="…"}`，有 `::slot` 时可传正文。
    - TSX 页面：源码中的 `interface Props` 或 `type Props = {…}`。属性名为参数名，`?` 为可选，字符串字面量联合（`'a' | 'b'`）为下拉选项，属性前的注释为说明，其中 JSDoc 的 `@default` 为默认值提示，`@role textarea` 用多行文本框（Markdown 模板写 `:param[名字]{role="textarea"}`）；`children` 表示可传正文，不作参数。
    - 新建组件的示例源码用 `interface Props` 声明参数，把这些写法各示范一次。
    - `/include` 选完页面后，页面声明了参数就直接打开面板。
    - 参数值里的换行存为 `&#10;`，`}` 存为 `&#125;`，指令始终是一行；`:param` 显示时保留换行。
      Rejected：`"""` 多行语法——要改解析器，不再是通用的 directive 写法，也会引人往参数里塞大段内容。
    - 指令里写了、页面没声明的参数照样显示并可编辑。
    Why：嵌入的源码难读不在 ID 本身，而在没有可视化；同 MediaWiki 可视化编辑器读 TemplateData，这里模板本身就是声明，不必另写。

### TSX_MODE 与审核
12. `TSX_MODE` 取 `off`、`review`、`dangerously-full-access`，缺省 `off`。环境变量给出默认值，实例 owner 可在实例设置中覆盖，数据库中的值优先。修改它要求服务端看到 5 分钟内重新验证过身份的会话。
    - `off`：TSX 不运行，页面只显示源码和「此实例未启用 TSX」。
    - `review`：运行最后一个过审的版本；从未过审的页面不运行。
    - `dangerously-full-access`：运行最新保存的版本。
    Why：开关影响整个实例，归部署者；数据库覆盖方便随手切换，重新验证挡住被借用的登录态。
13. 审核记录的是正文内容（sha1），存于独立的表，不在页面属性里，页面保存不能改写它。审核权只属于实例 owner。
14. 自动过审：实例 owner 在编辑器里的修改（修订来源 `web`），且修改前的正文已过审时，新正文自动过审。其他修改（agent、其他成员、或修改前的正文未过审）都待审，实例 owner 在 TSX 页面上看源码与 diff 后点「通过」。
    Why：不然 owner 在 agent 改过的代码上敲一个字，就会顺手放行 agent 的代码。
15. `review` 下，编辑器的预览默认不运行，需要手动点「运行预览」；它运行当前编辑中的源码，导入的其他页面仍用过审版本。每个页面独立审核。回滚出来的正文（修订来源 `rollback`）不自动过审。
    Why：预览以实例 owner 的登录态运行未审核的代码，那段代码能做 owner 能做的任何事，包括让自己过审；点「运行预览」就等于信任它，界面上直说。

### 安全模式
16. 访问时带上 `?safemode=1` 进入安全模式，状态存于 `localStorage`，只能点击横幅的「退出」离开，没有能关掉它的地址。安全模式下不执行任何用户提供的代码和样式（今后新增的同类能力也遵守）；进入时注销本源下所有 Service Worker（myo 自身不注册）。
17. 环境变量 `SAFE_MODE=true` 让整个实例进入安全模式，不可在实例设置中覆盖，优先于 `TSX_MODE`；服务端不再下发任何用户代码。
18. 服务端拒绝所有带 `Service-Worker: script` 请求头的请求。
    Why：上传的文件按上传时的类型返回，一个 `.js` 文件就能被注册成常驻的 Service Worker，`localStorage` 里的开关挡不住它。

## Acceptance
- 普通笔记（不含新指令）在后台、公开站点、CMS 接口中的输出不变；唯一的变化是未知的行内指令（如 `10:30` 里的 `:30`）按原文显示，不再被吞掉。
- `::include` 嵌入 Markdown 模板，参数、默认值、`::slot` 正确替换；代码块与行内代码里的同样文字不被处理；循环、超深、不可见页面只影响该处。
- CMS `?ast=1`、`?html=1` 返回展开结果，`expand=0` 返回原文。
- 新建 TSX 页面写一个计数器，在后台预览中可点击；被 Markdown 页面 `::include` 后在后台和公开站点都能交互；`:::include` 传入的正文作为 children 显示。
- TSX 中用 `myo:query` 读集合，只返回请求的行；匿名读者在公开站点只看到公开数据。
- TSX 中导入 Markdown 页面并传 props 与 children。
- `TSX_MODE` 三档行为符合上文；agent 修改后旧版本继续运行，通过审核后新版本生效；修改 `TSX_MODE` 未重新验证时被拒绝。
- `?safemode=1` 后组件不运行、横幅可退出；`SAFE_MODE=true` 时服务端拒绝下发 TSX 源码。
- `bun run typecheck` 与定向单测通过。
