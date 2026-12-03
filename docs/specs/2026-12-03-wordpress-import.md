# WordPress 导入

## Goal
让用户把 WordPress 站点导入 myocms：文章、页面、分类、标签、图片都还原。WordPress 站点长什么样无法预知，转换要忠实、可报告，不静默丢内容。

## Scope
- In：WXR 导出文件（WordPress「工具 → 导出 → 所有内容」）+ 可选的 `wp-content/uploads` 目录；设置「导入」栏的 WordPress 来源和命令行脚本两个入口；Gutenberg 与经典编辑器正文；`[ref]` 脚注短代码；只有数据库备份时的还原方案；GFM 脚注渲染修复。
- Out：直接读取数据库备份（`.sql`）；评论（之后做评论系统再说）；历史修订；导航菜单、小工具、主题与插件数据；从原站下载 uploads；zip / tar 包形式的 uploads（选文件夹即可）；后台任务式导入。

## Decisions
1. 输入只有 WXR。只剩数据库备份的站点，用 `scripts/wordpress/restore/` 里的 docker compose 起一个临时 WordPress（MySQL 初始化时导入备份，wp-cli 把旧域名换成本地地址），再从后台或 `wp export` 导出 WXR。
   Why：WXR 是 WordPress 的正式导出，跨版本稳定，自带每篇的固定链接；同一站点的 WXR 与数据库备份转出的结果实测一致。直接解析 `.sql` 要面对各种导出工具的语法、表前缀、插件表，支持面大且不受控。
   Rejected：同时支持 `.sql` —— 能力上没有多出什么，却要长期维护一种非正式格式。
2. 转换是与运行环境无关的纯模块（`src/shared/wordpress/`）：输入 WXR 文本和 uploads 目录中的相对路径集合，输出与 Notion 迁移同格式的 bundle（`pages` + `files`，文件以 uploads 相对路径标识）和报告。设置页在浏览器里调用它；`scripts/wordpress/convert.ts <export.xml> <bundle.json> [--uploads=<dir>]` 是 Node 包装，产物用 `scripts/notion/upload.ts` 上传。
   Why：与 Notion HTML 导入同一套结构，浏览器与脚本行为一致；导入接口无需改动。
3. WXR 读取：先把 CDATA 段整体取出，再按标签取字段（WXR 是固定格式的机器生成文件，不引入 XML 解析库）。
   - 站点：`wp:base_blog_url`、`title`、`description`。
   - 作者：`wp:author`，文章的 `dc:creator` 是登录名。
   - 分类与标签：`wp:term`（旧版导出为 `wp:category` / `wp:tag`），父级以 slug 关联；文章的 `<category domain nicename>` 关联到它们。
   - 文章：`item` 的 `wp:post_id`、`wp:post_type`、`wp:status`、`title`、`content:encoded`、`excerpt:encoded`、`wp:post_date`、`wp:post_parent`、`wp:menu_order`、`link`、`guid`、`wp:postmeta`；评论块（`wp:comment`）整体跳过。
4. 结构：
   - 根页面：站点名，描述取站点副标题。
   - 根下一个集合「文章」，成员是所有文章（`post`）。属性：发布日期（date，只取日期）、状态（select：已发布 / 草稿 / 待审 / 私密 / 定时）、分类（multi_select，层级拍平为 `父/子`）、标签（multi_select）、作者（select，取显示名）、原链接（url，取 `link`，解码为可读形式）。多选值按名称排序。默认表格视图按发布日期倒序。
   - WordPress 页面（`page`）是根下的普通子页面，按 `post_parent` 还原层级，按 `menu_order` 再按日期排序。
   - 摘要 → 页面描述；特色图片（postmeta `_thumbnail_id` 指向的附件）→ 封面。
   Why：日期、分类是要查、要排序的数据，适合集合；页面是树状内容。导入接口不接受创建时间，日期只能存成属性；myocms 的日期属性按日期显示和编辑，带时间会显示成 `…T21:27` 且一经编辑即被截掉。
5. 导入哪些：`post` 与 `page` 中状态为 publish / draft / pending / private / future 的全部导入，包括空页面和占位页面；跳过 `auto-draft`、`trash`、`inherit`（修订、附件）。其他文章类型（导航菜单项、自定义 CSS、全局样式等）跳过，按 `类型/状态` 计入报告。
   Why：别人的站点长什么样无法预知，占位页面也可能有意义，忠实导入后由用户自己删。
6. 页面 id 由「站点地址 + WordPress ID」确定性派生。默认全新导入（换成随机 id）；勾选沿用原 id（脚本 `--sync`）时，再导一次原位更新。
   Why：与 Notion 导入的两种模式一致。分批导入中途失败时，沿用原 id 重导即续上。
7. 正文：去掉 `<!-- wp:… -->` 注释后按 HTML 解析（hast）转成 myo markdown。没有 Gutenberg 块的正文先做 wpautop（空行分段、单换行变 `<br>`）。
   | HTML | 正文 |
   |---|---|
   | `p` `h1`–`h6` `ul` `ol`（嵌套）`blockquote`（`cite` 作为末行 `—— …`）`hr` | 对应 markdown |
   | `strong`/`b` `em`/`i` `s`/`del` `code` `u` `sup` `sub` `a` `br` | 对应行内语法或允许的 HTML |
   | `pre` | 代码块 |
   | `figure`/`img`（`figcaption` 作为说明） | `![说明](file:…)` |
   | `table` | GFM 表格（首行作表头，单元格内块元素以 `<br>` 连接） |
   | `iframe` | `::embed{src}` |
   | `details`/`summary` | `:::toggle[标题]` |
   | 图标字体（`i.material-icons`、`fa-*` 等） | 丢弃，计入报告 |
   | 其他容器（`div`、`center`、`.wp-block-button` 等） | 展开其内容，按标签和首个 class 计入报告 |
   | `script` `style` `form` 及动态块（`wp:search`、`wp:latest-posts` 等） | 丢弃，计入报告 |
8. 图片与附件：指向本站 `wp-content/uploads/` 的 `src`/`href` 先尝试去掉缩略图尺寸后缀 `-<宽>x<高>` 的原图，再尝试原样路径，在 uploads 目录中找到即作为 bundle 文件上传；找不到（或未提供目录）则保留原 URL，计入报告。
   Why：正文多引用 `-1024x448` 之类的缩略图，myocms 自己会生成缩略图，应存原图。
9. 站内链接：本站的主机与基础路径取自站点地址和各文章的 `guid`（站点换过域名或子目录时都认）。能对应到导入文章或页面的链接（`link`、`?p=`、`?page_id=`、`guid`，以及 `/index.php/…` 形式）改写为 `[文字](page:<id>)`；对应不上的保留原 URL，计入报告。
10. 短代码：`[ref]…[/ref]`（footnotes 插件）转成 GFM 脚注（正文 `[^n]`，文末定义）。其他 `[名称 …]` 形式的短代码原样保留，按名称计入报告。
11. 设置「导入」栏的 WordPress 来源：选择 WXR 文件，可再选择 uploads 文件夹（浏览器目录选择）。转换在浏览器内完成，报告先展示，确认后沿用现有流程分批写入：文件逐个上传（4 路并发），页面每批 25 个，最后分批整理链接。
    Why：目录选择只在上传某个文件时读取它，几 GB 的 uploads 也不占内存；用户无需先打 zip。
12. 导入是前端驱动的分批同步请求，不是后台任务；导入期间需保持页面打开。
    Why：每个请求都很小，避开 Worker 的单请求限制；WordPress 的 id 可确定派生，中断后沿用原 id 重导即可续上，暂不需要服务端任务队列。
13. GFM 脚注渲染：脚注链接 `href` 与目标 `id` 对齐（消毒器统一加 `user-content-` 前缀，remark-rehype 不再自加）；脚注区标题「注释」对视觉隐藏，返回链接用中文标签；脚注区以分隔线与正文分开、字号略小；语法文档含脚注写法。

## Acceptance
- ngnlwiki 的 WXR + uploads：「文章」集合 24 篇，日期、分类、作者正确，按日期倒序；6 个页面在根下；12 张正文图片显示原图；`[ref]` 显示为脚注，点击可跳转并返回；报告列出跳过的类型、展开/丢弃的元素、未知短代码，未映射的链接和图片为空。
- 设置页选 WXR 与 uploads 文件夹导入，结果与脚本导入一致。
- 沿用原 id 再导一次，页面数不变。
- 只有数据库备份时，按 `restore/` 的步骤能起站并导出 WXR。
- 本地造一个几千篇文章的站点导出 WXR，设置页导入能完成，记录耗时与瓶颈。
