# Notion 迁移

## Goal
把「万界大百科」（Notion 根页面 `1fafaad42d8580988cd5cdd4600c8465`）及格式沙盒一次性迁入 sili-cms，尽量不丢数据；暂不支持的内容保留原始数据，显示为「暂不支持」。

## Scope
- In：已发布到网络的页面树、数据库（集合、属性、视图、行）、附件、自定义表情、页面图标和封面。
- Out：评论、公式结果、私有页面（遇到时写成 notion.so 外部链接）、Notion 视图的筛选条件（当前数据里没有用到）。

## Decisions
1. 数据源是 Notion 网页端内部接口的 recordMap（`notion-client`，与 epb-universe 渲染用的同一份），匿名读取已发布页面。
   Why：实测公开 API 丢文字颜色、分栏比例、视图定义；markdown 导出丢书签网址、代码说明、选项卡结构，且颜色报错。recordMap 全部保留。
   Rejected：公开 API 逐块拉取；`ntn pages get` 的 markdown 方言——原因同上。
2. 请求带浏览器 user-agent。
   Why：Notion 前置的 Cloudflare 对 Node 默认 UA 返回 403。
3. 迁移分三步：爬取（缓存原始 recordMap 并立即下载附件）→ 转换（离线、可重复）→ 上传（经 HTTP API 分批导入）。
   Why：附件签名链接几小时内过期，必须当场下载；转换要反复调整，不能每次都请求 Notion。爬取并发为 2，429 时按 `Retry-After` 退避。
4. sili 页面 id 由 Notion id 换算（同样的 128 位，按 ULID 字母表编码），可逆。
   Why：引用不依赖遍历顺序；以后分批补导的页面会自动接上已有链接。
5. 指向未爬取页面的提及、链接到页面块写成 `[标题](https://www.notion.so/<id>)`，标题用 `getBlocks` 补拉。
6. 宿主页面私有、但行通过公开页面上的引用视图可读的数据库，挂到展示它的公开页面下；id 仍按原宿主换算。
7. 新增正文语法：`:span[…]{.c-色 .bg-色}`、`:::toggle[标题]{heading=n}`、`::::columns`/`:::column{ratio}`、`::::tabs`/`:::tab[标题]`、`:::table{row-header}`、`::bookmark{…}`、`::video{src}`、`::embed{src}`、`:emoji[名字]{src}`、`::toc`、`::notion{type id}`（暂不支持的块，原始类型和 id 保留）。代码块说明写在 fence 的 `title="…"` 里。
8. 页面图标、封面存为系统属性 `sys.icon`、`sys.cover`（emoji、URL 或 `file:<id>`），属性里的 `file:<id>` 计入文件引用。
9. 双向关联只保留一侧（优先单值的一侧），另一侧由反向关联推出。公式属性丢弃并在报告中列出。
10. 迁入的页面都标记为已发布，因为它们在 Notion 里本就公开。
11. 导入用开发接口 `/api/dev/import`（分批，父页面在前，可带 `sortKey` 和已上传文件的 id 映射）和 `/api/dev/rematerialize`，仅在 `DEV_IMPORT=1` 时开放；线上迁移期间临时打开，完成后关闭。

## Acceptance
- 本地导入后页面数、集合数与转换报告一致，只有两个根页面。
- 格式沙盒中颜色、分栏、选项卡、表格表头、书签、代码说明、页内数据库视图、视频、文件均正确显示；自定义表情显示为图片。
- 正文里没有残留的 `‣`；不支持的内容显示为「暂不支持」占位。
