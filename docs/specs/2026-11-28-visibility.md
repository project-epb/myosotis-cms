# 可见性、访问角色与对外接口

## Goal
用一套"可见性等级 + 访问角色"的规则，统一回答"谁能看、谁能改"：替代单一的「已发布」开关，覆盖 universe 读取、sili 自带的公开站点、agent 与脚本、以及将来的协作者。同时让 curl 等纯 HTTP 工具也能完整读写。

## Scope
- In：页面可见性等级与继承；API token 角色与工作区绑定；`/api/v1` HTTP 接口（与 MCP 同一实现）；公开站点（服务端渲染）；链接分享。
- Out：真人协作者账号与邀请（模型预留，后做）；评论；逐页 ACL。

## Decisions
1. 可见性四级：`private`（私人）< `workspace`（工作区可读）< `workspace_edit`（工作区可编辑）< `public`（公开）。页面自己的设置存于 `sys.visibility`，缺省为继承父页面；顶层页面缺省为 `private`。`page.visibility` 列存计算后的实际值，设置变化时重算整个子树。
   Why：一个等级比几个开关更不容易互相矛盾；继承让「在根页面设一次」就够，个别页面再覆盖。
2. 「已发布」并入可见性：`public` 即原来的已发布；CMS 与公开站点只读 `public` 页面。迁移时已发布的页面显式设为 `public`，其余不设（继承），保证 CMS 可读页面集合不变。`sys.published` 不再使用。
   Why：已发布本来就是"对外可见"，留两个概念只会让人困惑哪个起作用。
3. API token 是工作区里的访问主体，带角色：`public_reader`（只读公开页面，原 `cms`）、`reader`（读工作区可见与公开）、`editor`（另可写 `workspace_edit` 页面）、`admin`（读写全部，含私人页面与结构操作，原 `agent`）。token 可选绑定一个工作区（顶层页面），绑定后只看得到该工作区。现有 token 按原权限转换。
   token 本质上是代表创建者的工作区成员：实际权限 = min（token 角色，创建者在该工作区的角色）；修改记在创建者名下，来源标为该 token。当前只有所有者一个用户，所以 token 角色即实际权限；有协作者后，创建者被移出或降级，其 token 随之失效或降级。
   Why：页面可见性和访问权限用同一套比较规则；以后真人协作者也套用"成员 + 角色"，token 不会成为绕过成员权限的后门。
4. 角色与可见性：`reader` 可读 `workspace` 及以上；`editor` 可写 `workspace_edit` 页面；私人页面只有 `admin` 与网页登录的所有者可见。结构操作（`add_property`、`move_page`、`trash_page`、改可见性）仅 `admin`。
5. `/api/v1` 与 MCP 共用一份操作实现：`POST /api/v1/<操作名>`，请求体即参数 JSON，返回 JSON；`GET /api/v1` 列出全部操作及参数 JSON Schema（由同一份参数定义生成），并提供 OpenAPI 文档。鉴权为 `Authorization: Bearer <token>`，按角色放行。
   Why：后台接口是给界面用的底层格式，脚本难用；MCP 又不适合 curl。共用实现保证两边行为一致，新增操作两边同时获得。
6. 公开站点：独立的只读前端，由 Worker 服务端渲染 `public` 页面（封面、图标、标题、属性、正文、子页面、反链、嵌入视图的静态渲染），代码高亮、流程图、选项卡由一段小脚本增强。指向非公开页面的链接只显示文字。地址先用 `/s/<工作区 slug 或 id>/<页面 slug 或 id>`，之后可绑定独立域名（按 Host 路由到同一 Worker）。
   Why：独立域名与后台的登录 cookie 隔离；先用路径前缀不阻塞上线。
7. 公开站点由工作区设置里的总开关启用，默认关闭；默认 `noindex`（meta 与 `X-Robots-Tag`），开启索引后才输出 `sitemap.xml`。每页可配置 canonical 指向外部网站（如 universe 的对应地址）。渲染结果按「页面 id + 最新版本 id」缓存（Cache API），内容变化即换键，无需清缓存。
   Why：避免与 universe 抢 SEO；版本作缓存键最简单可靠。
8. 链接分享：为任意页面生成随机令牌链接 `/share/<token>`，持链接者可读该页面（可选含子页面），与可见性无关，可随时撤销。
   Why：发草稿给别人看的场景，不该为此把页面改成公开。

## Acceptance
- 根页面设为公开后整棵树可被 CMS 与公开站点读取；子页面单独设为私人后两者都读不到它。
- 迁移前后，用原 CMS token 读到的页面集合完全一致。
- `public_reader` token 调写操作返回 403；`admin` token 用 curl 能完成搜索、读、建、改（局部替换、按名改属性）、移动、回收。
- `GET /api/v1` 的参数说明与 MCP 工具定义一致。
- 公开站点关闭时 `/s/…` 返回 404；开启后公开页面可访问、带 noindex；非公开页面 404。
- 撤销分享链接后访问返回 404。

## Open questions
- 公开站点的独立域名用哪个。
