# Notion HTML 导出导入

## Goal
让用户把 Notion 自带「导出 → HTML」得到的文件夹或 zip 导入 Myosotis，页面树、正文布局、数据库都尽量还原。现有迁移只能读「已发布到网络」的页面；HTML 导出覆盖私有页面，且不需要爬取。

## Scope
- In：HTML 导出（含子页面）的页面树、正文、图片与附件、页面图标/封面/描述、数据库（属性、行、行页面、链接视图）；脚本入口和设置里的「导入」栏两个入口；默认全新导入，可选沿用 Notion id 更新已导入过的页面。
- Out：Markdown & CSV 导出格式；数据库视图的筛选、排序、画廊等视图类型（HTML 里没有）；评论；公式的定义（只导入结果）；导出时被 Notion 直接丢掉的块（嵌入 HTML、面包屑——HTML 里不留任何痕迹）。

## Decisions
1. HTML → bundle 的转换是一个与运行环境无关的纯模块：输入「路径 → 字节」的文件表，输出与现有迁移相同格式的 bundle（`pages` + `files`）和一份报告。HTML 用 hast（`hast-util-from-html`）解析，zip 用 `fflate` 解压。
   Why：同一份代码既给 Node 脚本用，也在浏览器里跑；hast 不依赖 DOM，两边行为一致。
   Rejected：浏览器 `DOMParser` + Node 端 linkedom —— 两套 DOM 实现细节不同，结果会不一致。
   Rejected：在 Worker 里解压转换 —— zip 可能几百 MB，超出请求体和 CPU 限制。
2. zip 与文件路径：
   - 只有当上传的 zip 里全是 `.zip`（Notion 分卷导出）时才展开内层 zip；否则内层 zip 是用户的附件，原样当文件。
   - zip 条目名按 UTF-8 解码。
   - HTML 里本地的 `href`/`src` 相对当前 HTML、URL 编码一次，解码一次即得包内路径；文件名本身可能含字面 `%`，不能解码第二次。
   - 页面 HTML 以「文件名以 32 位十六进制 id 结尾 + 含 `<article class="page">`」识别；其余 `.html` 是附件。
   Why：实测附件里有 `Cursors_….zip` 和 `preview.html`，误展开或误当页面都会出错；附件文件名含字面 `%E5…`，HTML 中写作 `%25E5…`；macOS `unzip` 解不开这类条目名，脚本也走 fflate 读 zip。
3. 转换产出的页面 id 与爬虫迁移相同：Notion id（取自 `<article id>`、`data-notion-page-id`、表格行 `<tr id>`、`collection-content` 块 id）按 ULID 字母表编码。上传前按模式决定是否换成新 id：
   - 默认（全新导入）：bundle 里的每个页面 id 和视图 id 都换成随机的新 id，出现在 bundle 任何位置（父页面、正文链接、视图嵌入、关联值、关联目标）的都一并替换，内部链接只在本次导入里互相连上。爬虫的 bundle 与 HTML 的 bundle 走同一个换算。
   - 沿用 Notion id（需用户主动开启）：原样上传，与此前导入的页面互相认得。
   Why：按 id 静默更新已有页面太隐性，用户以为在导入新内容，实际给已有页面写了修订；默认只新建，重复导入出现两份是用户看得见、删得掉的结果。保留沿用 id 的模式，给「再同步一次」和以后的 Notion 自动同步用。
4. 结构与链接：页面层级取自文件夹嵌套。凡带 `data-notion-page-id` 的链接（链接到页面块、提及、表格行标题），目标在本次导出里就写成 `:page{#id}`，否则写成 `[标题](https://www.notion.so/<id>)`；提及前的图标 `<img class="icon">` 丢弃。
5. 数据库：
   - 整页数据库是 `<article id>` 即数据库 id 的页面；内联数据库是带 `id` 的 `collection-content` 块，在宿主正文原位写成 `::view{#视图 id}`。两者都变成集合页，挂在展示它的页面下。表格 `cell-<属性 id>` 的 class 给出 Notion 属性 id。
   - 原始库与链接视图：同目录有 `<标题> <块 id>.csv` 的那个 `collection-content` 是原始库；其他行 id 都属于已知原始库的 `collection-content` 是链接视图，只给原始库加一个表格视图，并在原位写 `::view{#…}`。行都不属于导出内任何原始库的链接视图写成 `::notion{type="collection_view"}` 占位并计入报告。
   - 行以表格 `<tr id>` 为准。行可能没有单独的 HTML（标题链接指向 app.notion.com），此时只凭表格这一行生成成员页；有 HTML 的行，正文与属性表从那里取。
   - 属性类型：行页面的 `property-row-<type>` 给出确切类型（`auto_increment_id`、`created_time`、`last_edited_by` 等）；没有行页面时看表头图标（`font` 标题、`description` 文本、`hashtag` 数字、`arrow-circle-down` 单选、`list` 多选、`burst` 状态、`calendar` 日期、`friends` 人员、`attachment` 文件、`checkmark-square` 复选框、`link` 网址、`phone-call` 电话、`username` 邮箱、`formula` 公式、`cursor-button` 按钮、`numero` ID、`map-pin-alternate` 位置、`clock` 创建/编辑时间、`user-circle` 创建者/编辑者）；非标题列的单元格里出现带 `data-notion-page-id` 的链接即按关联处理。
   - 映射：文本/电话/邮箱/位置/人员/创建者/编辑者→text（人员取显示名，头像图片不导入）；数字/ID→number；单选/状态→select；多选→multi_select；日期/创建时间/编辑时间→date；复选框→checkbox；网址→url；文件→files；关联→relation（目标库在导出内时，否则丢弃）；公式→text，属性名为「<原名> (formula)」，值是导出时的计算结果。按钮丢弃并写进报告。
   - 选项只能拿到被用过的那些，颜色取 `select-value-color-*`（状态值同理，无 class 即 default）。
   - CSV 补全表格未显示的列：列名进 schema（类型未知按 text），值按标题匹配到行（标题在 CSV 内唯一时）；只出现在 CSV、没有 id 的行不导入，计入报告。
   - 视图：每个原始库一个表格视图，列顺序按导出的表格；没有筛选和排序。
   Why：HTML 与 CSV 都只有公式的计算结果，没有公式本身；存成带后缀的文本，看得出它是不再更新的快照。
   Why：HTML 只导出一个视图的可见列与行，行页面只列非空属性，CSV 有全部列但没有行 id，三者合起来最完整。表头图标在没有行页面时也能给出类型。
6. 正文映射（与现有迁移产出的语法一致）：
   | HTML | 正文 |
   |---|---|
   | `h1`–`h4` | `#`–`####` |
   | 连续的单项 `ul.bulleted-list` / `ol.numbered-list`（`start`）/ `ul.to-do-list`（`checkbox-on`） | 合并为一个列表，嵌套保留 |
   | `strong` `em` `del` `code`、`span[style*=border-bottom]` | 粗、斜、删除线、行内代码、`<u>` |
   | `mark.highlight-<色>`（可嵌套，`_background` 为底色） | `:span[…]{.c-色 .bg-色}` |
   | `details.toggle` | `:::toggle[标题]` |
   | `aside.callout`（`data-notion-callout-icon`、`-background`） | `:::callout{icon color}` |
   | `blockquote`（`<br>` 换行） | `>` |
   | `hr` | `---` |
   | `figure.image`（`figcaption`、本地或外链） | `![说明](file:… 或原 URL)`，外链图片不下载 |
   | `div.column-list` / `div.column`（`data-notion-column-ratio`） | `::::columns` / `:::column{ratio}` |
   | `table.simple-table`（`thead` 为表头行，`tbody th` 为行表头） | GFM 表格，有行表头时包 `:::table{row-header}` |
   | `figure` 内 `pre.code` 或单独 `pre.code`（`data-notion-code-syntax`、`figcaption`） | 代码块，说明写 `title="…"` |
   | `figure.equation`（`data-notion-equation`） | ` ```math ` |
   | `a.bookmark`（标题、描述、图标） | `::bookmark{…}` |
   | `div.source` 附件：视频扩展名 | `::video{src}`；其他 `[文件名](file:…)` |
   | `div.tab` / `details.tab-page` | `::::tabs` / `:::tab[标题]` |
   | `nav.table_of_contents` | `::toc` |
   | 其他认不出的块 | `::notion{type=…}` 占位，计入报告 |
7. 导入接口 `POST /api/workspaces/:ws/import`，分批接收 bundle 页面（父页面在前）、已上传文件的 key→id 映射和 `update` 开关；所有批次结束后再对本次导入的页面 id 分批 materialize。文件经现有 `/files` 接口逐个上传（按 sha256 去重，重复导入不会重复存储）。权限：导入到某页面下需要该页面的编辑权限，导入到顶层需要工作区 owner/member；更新已有页面需要它的编辑权限，改已有集合的属性结构需要完全访问。
   - `update` 关闭时只新建，遇到已存在的 id 报错，不碰已有页面。
   - 导入前的检查接口 `POST /api/workspaces/:ws/import/check` 返回已存在的页面和已有集合的结构，供沿用 id 模式在写入前报告「将更新 N 个页面」并对齐属性。
   - 开发接口 `/dev/import`、`DEV_IMPORT` 变量和 `upload.ts --reset` 删除；实例所有者的维护接口 `/rematerialize` 保留。
   Why：应用内导入面向普通用户，不能依赖开发接口；`--reset` 会清空所有工作区的页面，有了沿用 id 模式之后不再需要。代价：爬虫迁移不再自动把根页面设为公开，导入后手动设置。
8. 沿用 Notion id 模式下，已导入过的页面按 id 更新：
   - 同工作区已存在的页面写一个新修订（标题、正文、属性），正文经页面房间写入，与正在编辑的人合并；不移动位置。
   - 已存在的集合：导入的属性先按「名称 + 类型」对齐到已有属性、选项按名称对齐到已有选项（检查接口返回已有集合的结构，对齐在上传前完成），对不上的属性和选项并入；导入的视图按 id 追加，已有属性和视图不动。
   - id 已存在于另一个工作区：整次导入在写入前报错，指出冲突页面。
   Why：这个模式就是「再同步一次」；位置和视图可能已在 Myosotis 里调整过，HTML 又没有视图信息，覆盖它们只会丢东西。HTML 里没有 Notion 集合 id，算出的属性 id 与爬虫导入的不同；不按名称对齐，同一列会重复一份，正文嵌入的视图也找不到。
9. 导出的根页面放到用户选定的父页面下，或工作区顶层；导入的页面不设公开、不设访问级别，继承所在位置。
   Why：HTML 导出多为私有内容，不能像爬虫迁移那样默认公开。
10. 两个入口：
    - 脚本：`scripts/notion/convert-html.ts <文件夹或 zip> <bundle.json>` 产出 bundle；`upload.ts <baseUrl> <ws> <bundle.json> [--parent=<页面 id>] [--sync]` 走导入接口，不带 `--sync` 时换成全新 id（爬虫 `convert.ts` 的 bundle 同样适用），带 `--sync` 时先打印将更新的页面数再写入。
    - 应用内：设置的工作区分组新增「导入」栏（工作区成员和所有者可见）。栏里先选来源，目前只有「Notion（HTML 导出）」；再选目标位置（工作区顶层，或用页面选择器选一个页面）；勾选项「沿用 Notion id，更新之前导入过的页面」默认不勾，勾选时说明后果（已导入过的页面写新修订，旧内容在历史里可回滚）。选 zip 后在浏览器里转换，显示报告；沿用 id 时报告里写明将更新的页面数；导入时显示进度，结束后可打开导入的根页面。
    - 页面「…」菜单的「导入…」跳到这一栏并预选该页面为目标；侧边栏的导入按钮删除。
    Why：导入是独立功能，来源以后会有别的平台或一批 Markdown 文件，放在设置里单独一栏，新增来源只是加一个选项。

## Acceptance
- 小说导出（`ec2633a4-…_ExportBlock-…`，脚本读文件夹、应用内上传 zip 各一次）：页面数与导出中的 HTML 页面一致；「如临大敌出场人物」「图册」成为集合并在宿主正文原位显示，行属性（文本、数字、单选、多选、创建时间）和选项颜色正确；封面、图标、分栏图片、callout、简单表格表头显示正确。
- 测试数据库导出（`52349476-…_ExportBlock-….zip`）：3 行全部成为成员（行没有单独 HTML），各类型属性值与 Notion 一致，文件属性指向上传的 moehime.jpg，人员头像不出现在文件里，「函数 (formula)」文本属性的值为 57257 / 0 / 0，报告列出被丢弃的按钮。
- 格式沙盒导出（`aadb0949-…_ExportBlock-….zip`）：第 6 条表格里每一行都有对应内容且显示正确；「连接的数据源」显示为同一集合的第二个视图，没有多出第二个集合；`Cursors_….zip` 与 `preview.html` 作为附件上传，不被展开或当成页面；提及「万界大百科」成为 notion.so 链接。
- 同一份导出默认再导入一次：新建一整套页面，已有页面不变，新页面之间的链接互相指向新页面。
- 勾选沿用 Notion id 再导入：导入前报告将更新的页面数；页面数不变，变化了的页面各多一个修订，手动调整过的位置和视图保留；爬虫导入过的集合不出现重复属性。
- 导入到无编辑权限的页面下被拒绝；导入到另一个已含这些页面的工作区时，在写入任何页面前报错。
