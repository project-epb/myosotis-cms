# Token 归属用户，按空间或页面限定范围

## Goal
token 现在绑定一个工作区，同一个人有几个工作区就要配几个 MCP。改为所有 token 都属于创建者本人，由范围决定能进哪些工作区：一个 token 可以覆盖本人的全部工作区。MCP 与 `/api/v1` 按需指定工作区，并开放列出和修改工作区基本信息的操作。

## Scope
- In：token 范围（数据、权限、迁移、账号设置里的管理界面）；不带页面的操作加 `workspace` 参数；`list_workspaces`、`update_workspace` 两个操作。
- Out：MCP 的 OAuth 登录；第三方账号登录与绑定；通过接口新建工作区、管理成员、管理 token、改站点设置；连接多个页面、只连页面本身不含子页面。

## Decisions
1. 只有一种 token：属于创建者，级别 `public` / `view` / `edit` / `full`，范围三选一：
   - 全部工作区：本人当前及以后加入的所有工作区（`api_token.workspace_ids` 为空，`page_id` 为空）；
   - 指定工作区：`workspace_ids` 是一个或多个工作区 id 的 JSON 数组，每个工作区可以单独选级别，见 [2027-01-01-workspace-levels](2027-01-01-workspace-levels.md)；
   - 一个页面及其子页面：`page_id`，工作区就是该页面所在的工作区。
   Why：一个 MCP 配置覆盖全部工作区；只给一个页面的场景（网站读一棵子树）保留。多个页面、只给页面本身没有实际用途，后者还和沿父子继承的权限冲突。
   Rejected：工作区 token 与用户 token 两种并存——两套管理接口和界面，范围判断两条分支。
2. 可访问的工作区 = 范围内且本人仍是成员的工作区，每次请求实时判断；本人退出后 token 随之失去访问，被删的工作区留在 `workspace_ids` 里无害。在每个可访问工作区里的权限按工作区 spec 决定 9：`view` / `edit` 按本人的成员身份计算，不含本人被单独授予的页面权限；`full` 或连接页面时含本人权限；`public` 只读已发布页面。
   MCP 与 `/api/v1` 只在可访问的工作区里工作，在这之外连已发布的页面也读不到。CMS 读接口同样只认可访问的工作区，范围之外按匿名读者处理。
   Why：`view` token 不会读到私人页面；连接页面的 token 不会借道其他工作区跑出自己的子树。已发布的页面本来就能从 CMS 和公开站点读到。
3. 迁移：现有 token 的密钥、级别、连接页面不变；未连接页面的 token 范围设为原来的那个工作区。
   Why：线上网站（universe、博客）和各处 MCP 配置不需要改动，行为与迁移前一致。
4. 带页面 id 的操作由页面确定工作区，不需要也不接受 `workspace` 参数。不带页面的操作有可选参数 `workspace`（工作区 id 或别名）：`search`、`search_files`、`create_upload`、不带 `page_id` 的 `list_children`、不带 `parent_id` 的 `create_page`、`import_check` / `import_pages` / `import_finish`。`move_page` 移到顶层时，目标工作区取 `workspace`，省略时为页面当前所在的工作区。
   省略 `workspace` 时：只有一个可访问工作区就用它，否则报错并列出可选工作区。指定了范围外的工作区时报错。
   Why：页面 id 全局唯一，重复指定只会多出不一致的可能。多工作区时必填、报错带选项，参照 Notion MCP。
5. `list_workspaces`：列出 token 可访问的工作区，返回 id、名称、图标、别名、本人角色和 token 在那里的级别。
6. `update_workspace`：修改工作区的名称、图标和别名，校验与后台相同。要求 `full` token、本人是该工作区 owner、token 未连接页面。
   Why：只开放低风险的基本信息；建工作区、成员、token 由人在后台操作。
7. token 只在实例设置的「账号」页管理：新建、改名、改级别和范围、轮换、删除，每个登录用户只看到并管理自己的。工作区设置里不再有 token 页。新建后给出用法：范围只有一个工作区或一个页面时给 CMS 示例；非 `public` 级给 `/api/v1` 与 MCP 示例。
   Why：token 属于人而不是工作区。代价是共享工作区的其他 owner 看不到、也撤销不了你的 token，本实例基本单人使用，可以接受。
8. 修改 token 的级别或范围时清空 CMS 缓存。
   Why：CMS 响应按 token 缓存，收窄的权限不能继续返回之前能读到的内容。
9. token 的修改记录在本人名下，来源为 `agent:<token 名>`。
10. MCP 说明文字介绍 token 范围和 `workspace` 参数。
11. 新建在弹窗里进行，创建成功后同一个弹窗换成结果：密钥、复制按钮和决定 7 的用法。轮换后的新密钥也用这个结果弹窗。页面上平时只有说明、「创建 Token」按钮和列表；编辑仍在列表里原地展开。
    结果这一步点遮罩或按 Esc 都不关闭，只能点「关闭」按钮；关闭后密钥不再留在页面里。填表这一步照常可以关。
    Why：新建是偶尔做的事，常驻的表单把列表挤到很下面。密钥只显示一次，误关就得重新轮换。
12. 「账号」页在 API Token 之前列出「接入地址」：MCP、API、网站读取内容各一行，带复制按钮。
    Why：MCP 客户端可以授权登录，不需要 token，地址不该只在新建 token 之后才看得到；token 和已连接的应用两边都用得上，所以单独成节。

## Acceptance
- 迁移后，universe（`public`、连接「万界大百科」根页面）与博客（`view`、连接页面）用到的 CMS 接口返回与迁移前逐字节一致。
- 本人属于两个工作区时，用一个全部工作区的 token 配置 MCP：`list_workspaces` 列出两个；`search` 不带 `workspace` 报错且列出两个工作区，带上后只返回该工作区的结果；对两个工作区的页面都能 `read_page` / `update_page`，不传 `workspace`。
- 指定工作区的 token 读不到范围外工作区的页面（包括已发布的），指定范围外的 `workspace` 报错。
- 连接页面的 token 不传 `workspace` 也能 `search`，只返回子树内的结果。
- `view` token 读不到成员默认权限为 `none` 的页面，`edit` token 不能改权限、移动或回收页面。
- `update_workspace`：非 owner、非 `full` 或连接了页面的 token 被拒；别名冲突或不合规时报错。
- 「账号」页能新建三种范围的 token、编辑、轮换、删除，轮换后旧密钥立即失效。
- 新建和轮换后，结果弹窗点遮罩、按 Esc 都还在；点「关闭」后，页面上找不到密钥。
