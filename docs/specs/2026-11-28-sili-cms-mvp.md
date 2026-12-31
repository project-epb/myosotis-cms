# sili-cms 第一版

## Goal

一个自托管在 Cloudflare Workers 上的无头 CMS，带管理后台，用来替代 Notion，目前 epb-universe 网站把 Notion 当 CMS 用。管理后台同时是作者写小说设定集的知识库（关系复杂、互相引用的结构化数据加长篇正文），只有作者一人使用。sili-cms 不渲染任何公开页面，网站内容由 epb-universe 通过 CMS API 读取后自行渲染。

## Scope

- In：页面树、collection（共享 schema 的一批页面）、MW 式 revision 历史、md 正文与页面链接、类型化属性与 relation、表格和画廊两种 view 及其在正文中的嵌入、反链、R2 文件上传、管理员登录、只读的公开 CMS API。
- Out：Notion 导入工具、完整的文件管理器、离线模式（断网时浏览未打开的页面、离线新建或编辑，只做正在编辑页面的断线容错）、公开站点和前台渲染（由 epb-universe 负责）、epb-universe 从 Notion 切换到 sili-cms 的改造（另立 spec）、实时协同、多用户与权限、rollup、通用 formula、看板、日历、时间线 view、AI 功能。

## Decisions

### 运行环境

1. 部署在 Cloudflare Workers：D1 存全部数据，上传的文件存在本项目专用的 R2 bucket 里，一个 Worker 同时提供 API 和 SPA 静态资源，`/api/*` 进 Worker，其余走 SPA。
   Why：用户有 Workers Paid，D1 本身就是 SQLite；epb-universe 也在 Workers 上。
2. 前端用 React + Vite（`@cloudflare/vite-plugin`），后端用 Hono + Drizzle/D1；工程实践参考 only-chat（D1 迁移、Workers Builds 推送即部署）。
   Why：用户认为 React 的编辑器和 UI 生态更好；only-chat 已经在 Workers 上验证过这套组合。
   Rejected：Next.js（用户明确不用）；Vue（这个项目选 React 的生态）。

### 存储模型（MediaWiki 式）

3. `page`：`page_id`（ULID）、`parent_id`、`kind`（`page` / `collection`）、`title`、`latest_rev_id`、`slug`、`published`、时间戳（`slug`、`published` 物化自系统属性，见下文）。页面通过 `parent_id` 组成一棵树。`parent_id` 为空的顶级页面就是侧边栏的根，承担 project 的角色（比如「设定集」「小说A」），不另设 project 实体；跨项目的链接和 relation 照常可用。
   Why：跟用户现在的 Notion 组织方式一致；单用户、单站点，用不上按项目区分的设置。
4. revision 采用 MW 的 MCR（Multi-Content Revisions）结构：`revision`（`rev_id`、`page_id`、`parent_rev_id`、`user_id`、`timestamp`、`comment`）→ `slot`（`rev_id`、`role`、`content_id`）→ `content`（`content_id`、`sha1`、`size`、本体）。普通页面的 slot 是 `main`（正文 md）和 `props`（`{ [property_id]: value }`）；collection 页面是 `main`、`schema`、`views`。新 revision 里没变的 slot 继续指向原来的 content；相同 sha1 的 content 复用同一行。
   Why：只改属性时不必重存一遍正文。
   Rejected：每个 revision 把正文和属性打包成一个 blob——改一个属性就要整份正文重存一次，sha1 去重也不起作用。
5. 回滚、diff、查看历史都以整个 revision 为单位（所有 slot 一起），diff 按 slot 分别展示。
   Why：正文和属性必须一起回滚，不能出现"正文回去了、属性没回去"。
6. 连续编辑合并：最新 revision 的作者就是当前用户、且距现在不到 10 分钟时，新改动直接覆盖这条 revision 的 slot，不新增 revision；否则新建一条。窗口过后 revision 永久不变。被覆盖后没有任何 slot 引用的 content 由 cron 定期清理。编辑器自动保存，未提交的改动先暂存在浏览器本地（IndexedDB），断网时保留、恢复联网后自动重发。界面上保留一个"保存"按钮，作用是立即提交一次，旁边显示保存状态（已保存 / 保存中 / 离线未保存）。每次保存都带上它所基于的 slot content sha1，跟服务端当前值不一致时返回冲突，编辑器提示用户选择保留哪一版，不静默覆盖。
   Why：每次改动都记一条（MW 式），在表格里连改属性、编辑器自动保存时，噪音太多。同一用户可能在多台设备上编辑，所以需要冲突检测。
   Rejected：草稿表加显式保存——revision 能严格只追加，但多出一套草稿状态，手感像 MW 而不像 Notion。
7. 查询用的表全是派生表，保存时从最新 revision 同步物化，可以随时从 revision 重建：`prop_value`（当前属性值）、`relation`（`from_page`、`property_id`、`to_page`）、`page_link`（正文里的页面链接）。
   Why：照搬 MW 派生表（`pagelinks`、`page_props`）的思路；跟 SMW、Bucket 不同，数据直接从 slot 拿，不用解析正文，也不需要 job queue。
8. D1 单库容量不够时，学 ExternalStore 把旧 content 的本体挪到 R2，`content` 表只留指针。第一版不实现。

### collection

9. collection 是 `kind = collection` 的页面；`parent_id` 指向它的页面就是集合成员（Notion 式）。每页最多属于一个集合；成员页面的子页面不属于集合。
   Why：用户选择 Notion 式归属，位置明确，CMS 查询也简单。
   Rejected：页面归属与树结构分离、单集合；可多集合（SMW 分类式）——属性冲突和 view 定义会复杂一个量级。
10. schema 和 view 定义存在 collection 页面 revision 的 `schema` / `views` slot 里，所以 schema 改动也有历史。属性快照以 `property_id` 作键：属性改名不影响历史值；属性删除后，旧 revision 里仍保留原值，渲染为"已删除属性"。

### 属性类型

11. 第一版支持：`text`、`number`、`checkbox`、`date`（支持范围）、`url`、`select` / `multi_select`（选项定义在 schema 里，用选项 id 存值）、`files`（存 R2 对象 key）、`relation`（指向一个目标集合，单值或多值）。系统属性有标题、创建时间、最后编辑时间。
12. 系统属性使用保留前缀的固定 id（`sys.slug`、`sys.published`），用户属性一律是随机 id，两者不会冲突。系统属性跟用户属性一样存在 `props` slot 里，所以有历史；同时物化到 `page` 表的列上，`slug` 在同一父页面下唯一。系统属性在界面上固定显示，不能删除，也不能改类型。
    Why：CMS 按 slug 查询、按发布状态过滤，都需要稳定的键。
    Rejected：按名字约定（比如下划线开头的属性算内部属性）——属性的身份是 id，名字只是显示文本，改名后约定就失效了。
13. schema 里每个属性带一个 `internal` 开关；打开后，这个属性只在后台可见，CMS API 不输出。
    Why：作者笔记、废案这类内容要跟设定放在一起，但不能出现在网站上。
14. relation 只存在拥有字段的一侧，写进该页面 revision 的 `props` slot；目标页面上的反向列表从 `relation` 表查询，目标页面不会因此产生新 revision。
    Why：避免双写，也避免一次编辑在两边各生成一个 revision。
15. 不做 rollup、通用 formula，也不做计算属性。
    Why：epb 现有数据里只有一张表用到 Formula（八维属性求和），第一版先不管它。

### 正文

16. 正文是 md：CommonMark + GFM + `remark-directive` 指令语法 + 白名单原生 HTML（经 `rehype-sanitize` 过滤，放行 `ruby`、`details`/`summary`、`sup`、`sub`、`kbd` 这类纯排版标签）。有语义的结构一律用指令表达，不用 HTML。不用 frontmatter，属性只存在 `props` slot 里。
    Why：revision diff 就是文本 diff；不绑定编辑器；AI 读写友好。
    Rejected：结构化块树 JSON——diff 不可读，而且跟编辑器的 schema 绑死；MDX、VitePress 式的插值和组件标签——正文里的 `{`、`<` 有了特殊含义，只想写文章的人会莫名其妙写出报错，解析边界也说不清；而且正文里跑 JSX，内容就绑死在 React 上了。
17. 页面链接存页面 id，Notion mention 式：`:page{#<page_id>}` 渲染成目标页面的当前标题；`:page[文本]{#<page_id>}` 使用自定义显示文本。目标不存在时渲染成红链。
    Why：改名不会断链，不需要 MW 那套移动、重定向的包袱。
    Rejected：按标题链接（MW 式）——改名要靠重定向，或者批量改引用页面。
18. view 嵌入写作 `::view{#<view_id>}`。
19. 正文解析出的 mdast 按 `main` slot 的 content sha1 缓存，相当于 MW 的 parser cache，编辑器和 CMS API 共用。`:page` 的标题、红链状态和 `::view` 的数据在读取时解析，不进缓存。
    Why：revision 在合并窗口内可变，所以不能按 `rev_id` 作键；被链接的页面改名后，引用它的页面不需要重新解析。

### 编辑器

20. 编辑器是 CodeMirror 6，直接编辑 markdown 原文。显示效果靠装饰层实现：
    - markdown 语法高亮，标记符号用浅色显示；
    - `:page{#id}` 显示成带当前标题的标签，作为一个整体，光标跳过、退格整块删除；
    - 待办的 `[ ]`、`[x]` 显示成勾选框，点一下切换，光标不动；在它后面按退格只删掉 `]` 和空格，变回原文，补上又是勾选框；
    - `file:` 图片在所在行下方显示预览；
    - `::` 指令行用等宽字体显示。
    输入 `[[` 会弹出页面补全，选中后插入 `:page{#id}`。阅读模式和对照模式仍然用渲染好的 HTML。
   Why：所见即所存。存储格式是带自定义指令的 md，基于 ProseMirror 的所见即所得编辑器会先转成自己的文档树，保存时再转回 md，会改写自定义语法、规范化格式。
   Rejected：Milkdown、Tiptap 这类所见即所得编辑器——原因同上。

### view

21. view 是 collection 下的独立对象：`view_id`、类型、筛选、排序、显示列、画廊封面属性。view 定义存在 collection 页面的 `views` slot 里，改动也有历史。同一个 view 可以在多个页面里嵌入，所有嵌入共享同一个定义。
    Why：同一个数据源要能"到处嵌入"，这正是 AFFiNE 没做好的地方。
    Rejected：把 view 定义内联在指令参数里——复杂筛选难读，也做不到改一处、所有嵌入同步更新。
22. 第一版的 view 类型只有表格和画廊。画廊封面可以是某个 `files` 属性的第一张图，也可以是正文里第一张上传的图片：后者在保存时物化到 `page.cover_file` 列。
    Why：现有设定集的立绘都放在正文里，没有专门的封面属性。
23. view 的筛选和排序在服务端（CMS、嵌入）和管理后台共用同一份实现；后台集合页在本地计算，所以还没保存的 view 改动也能立即预览。
    手动顺序就是 `page.sort_key`，侧栏和集合成员共用，所有 view 共享同一个顺序。只有 view 没有设置排序时才能拖拽调整。拖拽时在相邻两页的 key 之间生成一个新 key（分数索引），只改写被拖动的这一行；新建页面用 ULID，所以总是排在最后。侧栏支持拖到某页上方或下方，也支持拖进某页成为它的子页面，但不能拖进自己的子树，集合也不能拖进集合。
    Why：每次拖拽只写一行，不需要重排所有兄弟页面。
    Rejected：每个 view 单独保存手动顺序——要多存一份数据，并且要和成员增删保持同步。

### 文件

24. 文件上传到专用 R2 bucket，D1 的 `file` 表记录 `file_id`、R2 key、sha256、大小、MIME、上传时间；同一 sha256 只存一份。`files` 属性存 `file_id`；正文里写作标准图片语法 `![说明](file:<file_id>)`，读取时解析成实际 URL。
   Why：正文保持标准 md 写法；换存储或 CDN 时只需改解析逻辑。
25. 文件引用是派生数据：从所有 revision 的 slot（包括历史版本）里提取 `file_id`。只有当前版本和所有历史版本都不再引用的文件，才算孤儿。正在当工作区图标的文件不算孤儿，换掉图标之前也不能删除。cron 定期标记孤儿，后台提供孤儿列表，可以预览，手动批量删除。不自动删除，第一版也不做完整的文件管理器。
   Why：历史 revision 回滚时还要用到旧文件；自动删除一旦出错就无法挽回。

26. `/files/<file_id>` 不需要登录就能读取，带长期缓存。
    Why：CMS 输出的图片 URL 要能直接给网站用；file_id 是不可猜测的 ULID。

### 鉴权与 CMS

27. 用 better-auth 管理账号和会话。第一版只有一个管理员账号，线上永远关闭注册。管理员账号由命令行脚本接管：脚本找到最早创建的那个用户，覆盖它的邮箱、名字和密码，并清掉它的其他登录方式和会话；还没有用户时就新建一个。忘记密码时也用同一个脚本。登录限流的计数存在 D1，因为 Worker 各个实例之间不共享内存。revision 记录 `user_id`。
    Why：用户选择自管账号，为以后扩展留余地。
    Rejected：Cloudflare Access + service binding。
28. CMS 是公开的只读 HTTP API，用 API token 鉴权，token 独立于用户账号。API 只返回 `published` 的页面和集合成员，不输出 `internal` 属性。正文以 markdown 和渲染后的 HTML 两种形式输出；HTML 里指向已发布页面的链接写成 `sili:page/<id>`，由网站自己映射成路由，指向未发布页面的链接不带标题，提供页面、集合成员列表（支持筛选和排序）、渲染结果、反向 relation 等内容。

## Acceptance

- 新建一个 collection，定义包含上述每种属性类型的 schema；新建成员页面并填写属性。改名属性后，旧 revision 仍能显示原值。
- 只改属性时，新 revision 的 `main` slot 指向原来的正文 content。10 分钟内连续编辑只产生一条 revision。
- 断网时继续编辑，状态显示"离线未保存"；恢复联网后改动自动提交。两台设备基于同一版本各自保存时，后保存的那台收到冲突提示。
- 编辑一个页面多次后，可以查看历史、对比任意两个 revision（正文和属性都能对比），并回滚到旧版本；回滚本身产生一个新 revision。对比只显示有改动的行和前后各 3 行，其余折叠，点一下展开。
- A 的 relation 指向 B 后，B 的页面上能看到反向列表，B 不产生新 revision。
- 正文里的 `:page{#id}` 在目标改名后显示新标题；目标删除后显示红链；目标页面能看到反链。
- 同一个表格 view 嵌入两个页面，修改筛选后两处同时生效；画廊 view 显示封面图。
- `files` 属性和正文里 `file:` 图片上传的文件进入 R2，并能正常显示。删掉引用后，只要还有历史版本引用，文件就不会出现在孤儿列表里；所有版本都不再引用之后才会出现，删除需要手动确认。
- `internal` 属性不出现在 CMS API 的输出中；同一父页面下 `slug` 重复时保存失败。
- 未登录时无法访问编辑后台，注册入口不存在。
- CMS API 不带 token 时被拒绝；带 token 时能读到已发布内容，读不到未发布内容。
- 正文里的 `<script>` 和事件属性在渲染结果中被过滤掉。
