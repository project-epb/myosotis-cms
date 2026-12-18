# Agent 改集合结构

## Goal
MCP 和 `/api/v1` 只能查集合、写成员、加属性，agent 没法建集合、改属性、管视图，用户只能自己去后台改。补齐这些操作，并让 `edit` 能做的事与 Notion 一致。

## Scope
- In：页面地址；建集合；属性的改名、改类型（含值转换）、选项编辑、关联设置、内部属性开关、排序、删除；视图的读取、新建、修改、删除；`edit` 级别的新建选项（MCP 与后台都适用）。
- Out：属性副本；把已有页面转换为集合（后台已有，agent 直接建新集合）；分享链接（`/share/<token>` 相当于密钥，不交给 agent）。

## Decisions
1. 新增操作（MCP 工具与 `/api/v1` 共用，`add_property` 保留）：
   - `create_collection(parent_id, title, properties?, workspace?)`：建空集合，`properties` 的形状同 `add_property` 的参数；建好后带一个默认表格视图，属性都显示在里面。父页面不能是集合（集合不能成为另一个集合的成员）。
   - `update_property(collection_id, property, name?, type?, options?, target_collection_id?, multiple?, internal?, position?)`：`options` 是完整的选项列表（`{ name, color?, rename_from? }`），按顺序覆盖现有选项，列表里没有的选项被删除，删除的选项只改定义、不改写成员的值；`position` 是在属性顺序中的下标。
   - `remove_property(collection_id, property)`：删除属性，并从所有视图的列、筛选、排序里移除；成员的值不改写。
   - `update_view(collection_id, view?, name?, type?, filters?, sorts?, columns?, cover?)`：不给 `view` 就新建；`filters`、`sorts`、`columns`、`cover` 按属性名传，给了就整体替换。`cover` 另可取 `@body`（正文首图）、`@page`（页面封面）；视图变成画廊时补默认封面，已有画廊不自动补。新建视图的默认名与已有视图重名时加序号。
   - `remove_view(collection_id, view)`：集合至少留一个视图。
   Why：属性和视图一律按名字指定，与现有工具一致，agent 才写得对；一个属性一次调用，比传整份 schema 更不容易误删别的属性。
   Rejected：一个 `update_collection` 接收整份 schema 和 views —— agent 要回传全部 id，一处写错就会悄悄删掉属性或视图。
2. 视图按 id 或名字指定；名字重复时报错，要求用 id。`read_page` 读集合时，在 `property_definitions` 之外再返回 `views`（id、名字、类型、筛选、排序、列、封面，都用属性名），并给出选项颜色。
3. 改类型复用后台的值转换规则和服务端实现，每个被改动的成员写一个修订（来源 schema）。每次调用转换一批成员（与后台同样每批 50 个），从改类型的那次调用开始，返回 `remaining`；`remaining` 大于 0 时，agent 用属性当前的名字和同一个 `type` 再调 `update_property`，直到为 0。转换完成前，成员的值还是旧类型，读取端（后台、CMS、MCP）都要容忍：列表类属性遇到单个字符串当作一个元素。续做时，转换前的定义从改类型那次的集合修订里取；成员已有这次转换写下的修订（来源 schema、同一备注），或值已不是旧类型的形状（有人按新类型改过），视为已处理；调用者无权编辑的成员不计入 `remaining`。上一次改类型还没转换完时，拒绝再改类型。
   Why：Worker 单次调用的 D1 查询数有上限，大集合一次转不完；状态都从修订里推出来，不用另建表。改类型的调用就转第一批，因为 agent 可能只调一次就停：50 个成员以内的集合一次转完。
   Rejected：成员太多就拒绝改类型 —— agent 会改不了大集合。
4. 权限：
   - `edit`：写成员页、新建单选/多选选项（MCP 的 `create_missing_options`、后台单元格里打字新建）、视图的增删改。
   - `full`：属性的增、改、删，选项的改名、改色、排序、删除（对集合的完全访问）；建集合（`full` token，对父页面有编辑权限，与建页面相同）。
   服务端判定保存所需级别时，schema 的变化若只是给已有的单选/多选属性追加选项，按 `edit` 处理。MCP 在成员页上新建选项时，另要求对集合本身有 `edit`（只连到成员页的 token、只被授权某个成员页的访客不行）。
   Why：与 Notion 一致；新建选项是填值的一部分，不该卡住有编辑权限的人，后台目前对 `edit` 用户也显示新建按钮，但保存会失败。
5. 每次结构改动写一条集合修订，备注说明改了什么（如「属性「年龄」改名为「岁数」」），在历史里显示为「AI · token 名」；改类型产生的修订来源为 schema，与后台一致。
6. `read_page` 返回 `url`（后台编辑地址 `/p/<id>`）和 `public_url`（公开页面在站点上的地址 `/s/<工作区别名或 id>/<slug 或 id>`，首页为 `/s/<别名>`，不公开时为 null）；`create_page`、`create_collection` 返回 `url`。MCP 说明和 `/api/v1` 目录写明本实例的网址和这两种地址的拼法。
   Why：用户让 agent 发编辑链接时，agent 不知道实例网址；两个 URL 很短，随页面返回比另设工具省一次调用。
7. `docs/api.md` 的工具列表和 MCP 说明同步更新。

## Acceptance
- `read_page` 给出可打开的后台地址；页面公开后 `public_url` 能访问，私有页面为 null。
- 用 `full` token：建一个带单选属性的集合；给属性改名、追加/重命名/删除选项、调整顺序；把一列文本改成数字，能转的转、不能转的清空，成员历史里有对应修订；删除属性后它从视图列里消失。
- 用 `full` token：新建一个按某属性筛选和排序的画廊视图，`read_page` 能读到它，`query_collection` 的结果与后台该视图一致；改名、删除视图都生效，删最后一个视图被拒绝。
- 用 `edit` token：`create_page` 带 `create_missing_options` 新建选项成功；`update_view` 成功；`update_property`、`remove_property`、`create_collection` 被拒绝。
- 后台以 `edit` 成员身份在单选单元格里打字新建选项，保存成功；改选项颜色的菜单不出现。
- 公开 token 读 CMS 接口的响应不变。

