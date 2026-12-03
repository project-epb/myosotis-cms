# WordPress 导入

## Goal
让用户把 WordPress 站点导入 myocms：站点已下线、只剩数据库 dump 和 `wp-content/uploads` 的，或者站点还在、能从后台导出 WXR 的：文章、页面、分类、图片都还原。WordPress 的数据不能假设长什么样，转换要忠实、可报告，不静默丢内容。

## Scope
- In：mysqldump 的 `.sql` 文件或 WXR 导出文件（WordPress「工具 → 导出」）+ 可选的 uploads 目录 → 与 Notion 迁移同格式的 bundle，经现有 `scripts/notion/upload.ts` 上传；Gutenberg 与经典编辑器正文；`[ref]` 脚注短代码；GFM 脚注渲染修复。
- Out：评论（之后做评论系统再说）；历史修订；导航菜单、小工具、主题与插件数据；设置里的导入入口（只做脚本）；从运行中的 MySQL 读取；从原站下载 uploads。

## Decisions
1. 两种输入，各由一个读取器转成同一组「WordPress 表行」（`posts` `postmeta` `terms` `term_taxonomy` `term_relationships` `users` `options`，列名与数据库一致），之后的转换只认这组表行，与来源无关。
   - mysqldump：脚本自己解析 `INSERT INTO` 语句，不依赖 MySQL。表前缀由 `<prefix>options` 中的 `siteurl` 所在表自动识别，`--prefix=` 可覆盖。
   - WXR：先把 CDATA 段整体取出再按标签取字段（WXR 是固定格式的机器生成文件，不引入 XML 解析库）。站点信息取自 `wp:base_blog_url` / `wp:base_site_url` / `title` / `description`；作者以登录名关联；分类与标签取自 `wp:term`（旧版导出为 `wp:category` / `wp:tag`），父级以 slug 关联；评论块整体跳过。
   - 输入类型按文件内容识别（`<rss` 开头的 XML 为 WXR）。
   Why：站点已下线时只有 dump；站点还在时 WXR 是 WordPress 的正统导出，用户不需要碰数据库。两者内容等价，只差读取方式。
2. 转换代码放在 `scripts/wordpress/`，入口 `convert.ts <dump.sql 或 export.xml> <bundle.json> [--uploads=<dir>] [--prefix=]`，输出 bundle 并打印报告。上传沿用 `scripts/notion/upload.ts`（全新导入或 `--sync`）。
   Why：bundle 格式与来源无关，导入接口和上传脚本无需改动。
3. 结构：
   - 根页面：站点名（`blogname`），描述取 `blogdescription`。
   - 根下一个集合「文章」，成员是所有文章（`post`）。属性：发布日期（date，`post_date` 的日期部分）、状态（select：已发布 / 草稿 / 待审 / 私密 / 定时）、分类（multi_select，层级拍平为 `父/子`）、标签（multi_select）、作者（select，取 `display_name`）、原链接（url：WXR 用每篇的 `link`；dump 没有现成链接，按站点 `permalink_structure` 生成）。默认表格视图按发布日期倒序。
   - WordPress 页面（`page`）是根下的普通子页面，按 `post_parent` 还原层级，按 `menu_order` 再按日期排序。
   - 摘要 `post_excerpt` → 页面描述；特色图片（postmeta `_thumbnail_id`）→ 封面。
   Why：文章的日期、分类是要查、要排序的数据，适合集合；页面是树状内容。导入接口不接受创建时间，日期只能存成属性。
   Why（只存日期）：myocms 的日期属性按日期显示和编辑，带时间的值显示成 `2021-12-04T21:27`，一经编辑时间就被截掉。
4. 导入哪些：`post` 与 `page` 中状态为 publish / draft / pending / private / future 的全部导入，包括空页面和占位页面；跳过 `auto-draft`、`trash`、`inherit`（修订、附件）。其他文章类型（导航菜单项、表单、全局样式等）跳过，按类型计入报告。
   Why：别人的 WordPress 长什么样无法预知，占位页面也可能有意义，忠实导入后由用户自己删。
5. 页面 id 由「站点 URL + WordPress ID」派生（与 Notion 转换同样的确定性派生方式），重复转换得到相同 id，`--sync` 可在原位更新。
6. 正文：去掉 `<!-- wp:… -->` 注释后按 HTML 解析（hast）转成 myo markdown。没有 Gutenberg 块的正文先做 wpautop（空行分段、单换行变 `<br>`）。
   | HTML | 正文 |
   |---|---|
   | `p` `h1`–`h6` `ul` `ol`（嵌套）`blockquote`（`cite` 作为末行）`hr` | 对应 markdown |
   | `strong`/`b` `em`/`i` `s`/`del` `code` `u` `sup` `sub` `a` `br` | 对应行内语法或允许的 HTML |
   | `pre` | 代码块 |
   | `figure`/`img`（`figcaption`） | `![说明](file:…)` |
   | `table` | GFM 表格（单元格内容压成一行） |
   | `iframe` | `::embed{src}` |
   | `.wp-block-button` 链接 | 普通链接 |
   | 其他元素（`div`、`span`、`center` 等容器） | 展开其内容，按标签名计入报告 |
   | `script` `style` `form` 及 `wp:search`、`wp:latest-posts` 等动态块 | 丢弃，计入报告 |
7. 图片与附件：指向本站 `wp-content/uploads/` 的 `src`/`href` 去掉缩略图尺寸后缀 `-<宽>x<高>` 后映射到 uploads 目录中的原图，作为 bundle 文件上传；目录里找不到则保留原 URL，计入报告。
   Why：正文多引用 `-1024x448` 之类的缩略图，myocms 自己会生成缩略图，应存原图。
8. 站内链接：指向本站且能对应到导入的文章或页面的链接（原链接、`?p=`、`?page_id=`、`guid`）改写为 `[文字](page:<id>)`；对应不上的保留原 URL，计入报告。本站识别 `siteurl`、`home` 以及 `guid` 中出现过的主机。
9. 短代码：`[ref]…[/ref]` 转成 GFM 脚注（正文 `[^n]`，文末定义）。其他 `[名称 …]` 形式的短代码原样保留，按名称计入报告。
10. GFM 脚注渲染修复：
    - 脚注链接的 `href` 与目标 `id` 对得上（当前 id 被加了两次 `user-content-` 前缀，点击无法跳转）。
    - 脚注区标题和返回链接用中文（「注释」「返回正文」）；标题对视觉隐藏，脚注区以分隔线与正文分开、字号略小。
    - 语法文档加入脚注写法。

## Acceptance
- `convert.ts` 对 ngnlwiki 的 dump + uploads 输出 bundle，报告列出跳过的文章类型、展开/丢弃的元素、未映射的链接与图片、未知短代码。
- 本地新建工作区，用 `upload.ts` 导入后：「文章」集合有 24 篇文章，日期、分类、作者正确，按日期倒序；6 个页面在根下；12 张正文图片显示原图；`[ref]` 显示为脚注，点击可跳转并返回。
- 同一 bundle 用 `--sync` 再导一次，页面数不变。
- 同一站点的 dump 与 WXR 转出的 bundle：页面、属性、正文一致（站点地址不同导致的链接差异除外）。
