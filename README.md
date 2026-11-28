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
- `GET /api/cms/collections/:id`：集合属性定义与已发布成员
- `GET /files/:id`：文件（公开）

## 部署

线上地址是 `cms.epb.wiki`，用 Cloudflare Workers Builds 从 `master` 分支自动部署：

- 构建命令：`bun run build`
- 部署命令：`bun run deploy`（先对远端 D1 执行迁移，再 `wrangler deploy`）

D1、R2 和 `BETTER_AUTH_SECRET` 密钥已经建好了。管理员账号用 `ADMIN_PASSWORD=… bunx tsx scripts/reset-admin.ts <email> <name> --remote` 接管。

## AI 助手（MCP）

在「设置」里创建「AI 助手」类型的 token，然后在 Claude Code 里：

```sh
claude mcp add --transport http sili https://cms.epb.wiki/mcp --header "Authorization: Bearer <token>"
```

工具：`search`、`list_children`、`read_page`、`create_page`、`update_page`、`query_collection`、`add_property`、`move_page`、`trash_page`；正文语法指南是资源 `sili://docs/syntax`。agent 的修改在历史里标为「AI · token 名」，不会和网页编辑合并。设计见 `docs/specs/2026-11-28-mcp.md`。
