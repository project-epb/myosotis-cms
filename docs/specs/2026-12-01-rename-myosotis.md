# 改名为 Myosotis

## Goal
「SILI」在大多数人那里指 SILI bot（聊天机器人），这个项目没法用简称称呼。改名为 Myosotis，正式简称 myo，对外定位一并改写。

## Scope
- In：产品名与定位文案（README、文档、界面、MCP 说明）；许可相关文件里的名称；协议标识；仓库名；本仓库内的 SILI 字样。
- Out：Cloudflare 资源名（Worker、D1、R2）；epb-universe 里的命名；聊天机器人 SILI bot。

## Decisions
1. 产品名 **Myosotis**，正式简称 **myo**，不设中文产品名。仓库留在 project-epb，从 `sili-cms` 改名为 `myosotis-cms`；npm 包名 `myosotis-cms`，以后发布用 `@project-epb/myosotis`。
   Why：Myosotis 取自男主角麦莎缇的原名，辨识度高；myo 不与 SILI bot、MediaWiki（MW）撞车。EPB 是统一品牌，仓库名里的 cms 让人看出它是什么。
   Rejected：Universe CMS — 与 epb-universe 撞名且太泛；Myosotis Wiki — 缩写 MW 与 MediaWiki 冲突。
2. 定位用英文：一句话描述 **A self-hosted, Notion-like knowledge base that doubles as your website and headless CMS.**，用作 GitHub 仓库描述和 README 标题下的副标题。三个卖点 **AI-native · Markdown-first · Fully versioned** 放在 README 标题下的横幅里，并作为 GitHub topics（`ai-native`、`markdown`、`versioning`）。Fully versioned 的说明里写 MediaWiki 那一面：每次保存都是版本、链接按 id 不怕改名、反向链接。「Notion」只作描述，不进名字和 logo。
   Why：一句话说清是什么，卖点单独成行，短而不挤；用 versioned 而非 version control，避免被理解成 Git。
3. 许可文件：`TRADEMARKS.md` 保护的名称改为 Myosotis（含 myosotis-cms 写法）；`ATTRIBUTION.md` 要求保留的署名改为「Powered by Myosotis」，设置页同步。
4. 标识分两类。外人或 agent 不看文档就会直接碰到的，用 **myo-cms**，让人一眼看出是个 CMS：MCP 服务名 `myo-cms`（设置页生成的 MCP 配置里也是，agent 看到的工具名是 `mcp__myo-cms__*`），新 token 前缀 `myocms_`（不带连字符，双击能整段选中），下载外部文件时的 User-Agent `myo-cms`，脚本环境变量 `MYO_CMS_*`。只在产品内部、有文档说明的地方用 **myo**：CMS HTML 里的页面链接 `myo:page/<id>`，MCP 资源 `myo://docs/syntax`，文档示例代码块语言标记 `myo`，样式类名 `prose-myo`。旧 token（`sili_` 开头）照常可用：token 按哈希查找，前缀只是外观。
   Why：产品出名之前，单独出现的「myo」看不出是什么；唯一的 CMS 消费者 epb-universe 只读 AST，不解析 `sili:page/`，改动不影响它。
5. 浏览器里已存的数据不改键名：IndexedDB 库 `sili`（未发出的草稿）和 localStorage 键 `sili.*` 保持原名。
   Why：改名会让升级前未保存的草稿和本机设置丢失，换来的只是内部名字好看。
6. Cloudflare 资源名不变：`wrangler.jsonc` 里的 Worker 名、D1 库名、R2 桶名维持 `sili-cms*`。
   Why：R2 桶无法改名、D1 改名要迁移数据，Worker 改名会断开已绑定的自定义域；这些名字用户看不到。
7. 实例名默认值改为 Myosotis；已经设置过实例名的部署不受影响。

## Acceptance
- 仓库内除 Decisions 5、6 保留的标识和历史 spec 外，不再出现 SILI / sili 字样。
- 新建 token 以 `myo_` 开头；旧 `sili_` token 仍能读 CMS、调 MCP。
- 设置页显示「Powered by Myosotis」，MCP 配置片段的服务名为 `myo`。
- 公开站点与分享页里的页面链接正常跳转（`myo:page/` 被改写为站点地址）。
- 升级前留在 IndexedDB 的草稿在升级后仍能恢复。
