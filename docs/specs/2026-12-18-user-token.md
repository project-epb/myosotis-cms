# 用户级 token 与工作区接口

## Goal
token 现在绑定一个工作区，同一个人有几个工作区就要配几个 MCP。新增代表本人、覆盖本人全部工作区的用户 token，MCP 与 `/api/v1` 按需指定工作区，并开放列出和修改工作区基本信息的操作。

## Scope
- In：用户 token（数据、权限、账号设置里的管理界面）；不带页面的操作加 `workspace` 参数；`list_workspaces`、`update_workspace` 两个操作。
- Out：MCP 的 OAuth 登录；第三方账号登录与绑定；通过接口新建工作区、管理成员、管理 token、改站点设置；把用户 token 限定到部分工作区。

## Decisions
1. token 分两种：工作区 token（现状不变）和用户 token。用户 token 的 `api_token.workspace_id` 为空，属于创建者，代表本人访问其加入的所有工作区；级别只有 `view` / `edit` / `full`，不能连接页面。
   Why：一个 MCP 配置覆盖全部工作区。`public` 级只读公开页面，不需要身份；连接页面是针对一个工作区的授权，放在工作区 token 上。
2. 用户 token 在每个工作区里的权限，与同级别、未连接页面的工作区 token 相同：`view` / `edit` 按本人的成员身份计算，不含本人被单独授予的页面权限；`full` 等同本人。可访问的工作区按成员关系实时判断，本人退出工作区后 token 随之失去访问。
   MCP 与 `/api/v1` 只在 token 够得到的工作区里工作：工作区 token 只在自己的工作区，用户 token 只在本人加入的工作区。在这之外，连已发布的页面也读不到。
   Why：沿用工作区 spec 决定 9 的规则，`view` token 不会读到私人页面；连接页面的 token 也不会借道其他工作区跑出自己的子树。已发布的页面已经可以从 CMS 和公开站点读到。
3. 带页面 id 的操作由页面确定工作区，不需要也不接受 `workspace` 参数。不带页面的操作新增可选参数 `workspace`（工作区 id 或别名）：`search`、`search_files`、`create_upload`、不带 `page_id` 的 `list_children`、不带 `parent_id` 的 `create_page`、`import_check` / `import_pages` / `import_finish`。`move_page` 移到顶层时，目标工作区取 `workspace`，省略时为页面当前所在的工作区。
   省略 `workspace` 时：工作区 token 用自己的工作区；用户 token 在本人只属于一个工作区时用它，否则报错，错误里列出可选工作区。工作区 token 指定其他工作区时报错。
   Why：页面 id 全局唯一，重复指定只会多出不一致的可能。多工作区时必填、报错带选项，参照 Notion MCP。
4. `list_workspaces`：列出 token 能访问的工作区，返回 id、名称、图标、别名和本人角色。工作区 token 只返回自己的工作区。
5. `update_workspace`：修改工作区的名称、图标和别名，校验与后台相同。要求 `full` token、本人是该工作区 owner、token 未连接页面。
   Why：用户只开放低风险的基本信息；建工作区、成员、token 由人在后台操作。
6. CMS 读接口（`/api/cms`）同样接受用户 token，读取范围按决定 2。
   Why：token 解析为同一个身份，不另设限制。
7. 用户 token 在实例设置的「账号」页管理：新建、改名、改级别、轮换、删除，每个登录用户只看到并管理自己的。新建后给出 MCP 与 `/api/v1` 的用法。工作区设置里的 token 列表不显示用户 token。
8. 用户 token 的修改记录与工作区 token 相同：记在本人名下，来源为 `agent:<token 名>`。
9. MCP 说明文字改为介绍两种 token 和 `workspace` 参数。

## Acceptance
- 本人属于两个工作区时，用一个用户 token 配置 MCP：`list_workspaces` 列出两个；`search` 不带 `workspace` 报错且列出两个工作区，带上后只返回该工作区的结果。
- 同一个用户 token 对两个工作区的页面都能 `read_page` / `update_page`，不传 `workspace`。
- `view` 用户 token 读不到成员默认权限为 `none` 的页面，`edit` 用户 token 不能改权限、移动或回收页面。
- 现有工作区 token 行为不变；指定其他工作区时报错。
- `update_workspace`：非 owner、非 `full` 或连接了页面的 token 被拒；别名冲突或不合规时报错。
- 「账号」页能新建、轮换、删除用户 token，轮换后旧密钥立即失效；工作区设置的 token 列表里看不到它们。
