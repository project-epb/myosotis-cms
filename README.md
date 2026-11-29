# sili-cms

自托管在 Cloudflare Workers 上的无头 CMS，带管理后台：后台是设定集知识库，网站通过只读 CMS API 读取已发布内容。设计决定见 `docs/specs/`。

技术栈：React + Vite（`@cloudflare/vite-plugin`），Hono，Drizzle + D1，R2，better-auth。

## 本地开发

```sh
bun install
# .dev.vars 需要 BETTER_AUTH_SECRET；DEV_IMPORT=1 打开开发用导入接口
wrangler d1 migrations apply sili-cms-db --local
ADMIN_PASSWORD=… bunx tsx scripts/reset-admin.ts <email> <name>    # 注册是关闭的；接管第一个用户（没有就创建），忘记密码也用它
bun run dev                                                          # http://localhost:5188
```

改 `src/server/db/schema.ts` 后用 `bun run db:generate` 生成迁移。

## 从 Notion 拉测试数据

`scripts/import-notion.ts` 通过 `ntn` CLI 读取公开 API 的 JSON（不使用 Notion 的 markdown 导出，那个会丢信息），转换成导入包：

```sh
bunx tsx scripts/import-notion.ts bundle.json <data_source_id>... --rows 40
```

导入包由开发接口 `POST /api/dev/import` 写入（需要 `DEV_IMPORT=1` 和管理员会话），`reset: true` 时会先清空所有页面数据。

## CMS API

`Authorization: Bearer <token>`，token 在后台「设置」里创建。

- `GET /api/cms/pages/:id`：页面、解析后的属性、markdown 与 HTML 正文、子页面、反链、反向关联
- `GET /api/cms/collections/:id`：集合属性定义与可读成员；`?view=<视图 id>` 按该视图筛选排序并附视图信息
- `GET /files/:id`：文件（公开）

## 部署

线上地址是 `cms.epb.wiki`，用 Cloudflare Workers Builds 从 `master` 分支自动部署：

- 构建命令：`bun run build`
- 部署命令：`bun run deploy`（先对远端 D1 执行迁移，再 `wrangler deploy`）

D1、R2 和 `BETTER_AUTH_SECRET` 密钥已经建好了。管理员账号用 `ADMIN_PASSWORD=… bunx tsx scripts/reset-admin.ts <email> <name> --remote` 接管。

## 对外接口与 AI 助手

在「设置」里创建 API token，选择角色（公开读者 / 读者 / 编辑 / 管理员），可以限定在一个工作区。页面能否被读写由 token 角色和页面的可见性共同决定，见 `docs/specs/2026-11-28-visibility.md`。

- 网站：`/api/cms/*`。不带 token 按匿名读者处理，只读公开页面，并按 IP 限流（每分钟 60 次）；带 token 按其角色读取、不限流。接口：`pages/:id`（默认 markdown 加 `refs`，`?html=1` / `?ast=1` 另附 HTML / 语法树）、`collections/:id`（`?view=` 按视图）、`spaces/<工作区>/slugs/<slug>`、`spaces/<工作区>/search?q=`、`spaces/<工作区>/pages`。文本属性里的提及保留 `:page{#id}`，由 `refs.pages` 说明。页面响应含 `ancestors`（面包屑）与 `description`（摘要）。响应带内容版本的 ETag，用 `If-None-Match` 再验证时内容未变返回 304。
- 脚本：`POST /api/v1/<操作名>`，请求体是参数 JSON；`GET /api/v1` 列出全部操作和参数，`/api/v1/openapi.json` 是 OpenAPI 文档。
- Claude Code 等 agent：MCP，与 `/api/v1` 是同一套操作。

```sh
curl -X POST https://cms.epb.wiki/api/v1/search -H "Authorization: Bearer <token>" -d '{"query":"…"}'
claude mcp add --transport http sili https://cms.epb.wiki/mcp --header "Authorization: Bearer <token>"
```

操作：`search`、`list_children`、`read_page`、`create_page`、`update_page`、`query_collection`、`add_property`、`move_page`、`trash_page`；正文语法指南是 MCP 资源 `sili://docs/syntax`，也在 `/api/docs/syntax`。经 token 的修改在历史里标为「AI · token 名」，不会和网页编辑合并。
