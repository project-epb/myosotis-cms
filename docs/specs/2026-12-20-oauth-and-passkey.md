# 登录方式与 OAuth 授权

## Goal
myocms 要成为主人各个项目的身份中枢：Only Chat、Flare Drive、控制台等应用跳到 myocms 登录；MCP 客户端（claude.ai 远程连接器、Only Chat 的 MCP 插件）通过 OAuth 授权访问内容，不再手动粘贴 token。登录 myocms 本身增加 Passkey 和 GitHub。

## Scope
- In：Passkey 登录与管理；GitHub 登录与绑定；myocms 作为 OAuth 2.1 / OIDC 授权服务器（自建应用、动态注册、授权页、已授权应用的管理）；MCP 与 `/api/v1` 接受 OAuth access token。
- Out：多账号（注册、邀请、成员管理）；GitHub 以外的第三方登录；CMS 读接口接受 OAuth token（网站继续用 token）；Client ID Metadata Document（CIMD）；清理没有授权记录的动态注册应用。

## Decisions
1. 实例仍是单账号，但新增的数据都按 `user_id` 归属：Passkey、第三方绑定、授权记录、自建应用都记在用户名下。
   Why：暂不做多账号，但以后加人时不需要改数据结构或迁移。
2. 登录方式：
   - 邮箱密码；
   - Passkey：使用可发现凭据，不用先输入邮箱；
   - GitHub。
   三种方式都只能登录已有账号。Passkey 和 GitHub 在「账号」页绑定：登录状态下添加或删除 Passkey（可改名），绑定或解绑 GitHub。
   Why：主人要求暂时不允许第三方登录自动创建账号。
3. 用 GitHub 登录时，如果这个 GitHub 账号没有绑定任何账号，就按注册开关处理：
   - 注册关闭时（`canRegister` 为 false，即已有账号或未设 `ALLOW_REGISTER`），提示「网站暂时未开启注册功能」，不创建账号；
   - 注册开启时，与邮箱注册相同，创建第一个账号。
   绑定只能在已登录状态下从「账号」页发起。不按邮箱相同自动关联。
   Why：GitHub 邮箱相同就自动并入账号，等于把登录权交给了 GitHub 的邮箱验证。
4. GitHub OAuth App 由部署者在 GitHub 创建，回调地址为 `<实例地址>/api/auth/callback/github`。client id 和 secret 用环境变量配置；未配置时登录页和账号页不显示 GitHub。
5. myocms 作为授权服务器，使用 `@better-auth/mcp`。它是 `@better-auth/oauth-provider` 针对 MCP 的配置：受保护资源为 `<实例地址>/mcp`，签发的 token 绑定这个资源。OIDC 登录也由它提供。支持以下 scope：
   - `openid` `profile` `email`：只给身份，即账号 id、名称、头像、邮箱，用于「用 myocms 登录」；
   - `content`：访问内容，权限等同一个 token。
   Why：给 Only Chat 这类应用登录只需要知道是谁，不应顺带拿到读写内容的权限。
   Rejected：直接用 `oauth-provider` 并自己写资源元数据和 401 质询。官方的 MCP 插件已经实现了这些。
6. 授权页显示应用名称和回调地址的域名，以及请求的 scope。请求了 `content` 时，授权页让用户选级别和范围，选项和新建 token 相同：
   - 级别：`public` / `view` / `edit` / `full`；
   - 范围：全部工作区、指定工作区（可以各选各的级别，见 [2027-01-01-workspace-levels](2027-01-01-workspace-levels.md)），或一个页面及其子页面。
   同意后，access token 按这个级别和范围判断权限，判断逻辑与 token 是同一套。授权记录按用户和应用保存，同一个应用再次请求相同 scope 时不再弹授权页。
   Why：主人要求授权像 token 一样可选范围；共用一套判断，不会出现两种权限语义。
7. 应用有两种来源：
   - 自建应用：在实例设置的「应用」页新建，填名称和回调地址，得到 client id 和 secret（机密客户端）。可以改名称和回调地址、轮换 secret、删除。回调地址须是 https，本机调试可用 `http://localhost` 或 `http://127.0.0.1`。
   - 动态注册（RFC 7591）：不需要预先认证，必须使用 PKCE，scope 限 `openid profile email offline_access content`。回调到 `http://localhost` 的客户端（Claude Code）按本机应用登记，回调到 https 的按网页应用登记。
   Why：Only Chat、Flare Drive 是主人自己的服务端应用，适合机密客户端；claude.ai 等 MCP 客户端只会动态注册。动态注册的应用没有主人登录并同意就拿不到任何东西。
8. 「账号」页新增「已连接的应用」（同 Notion 的连接管理），列出每个已授权的应用：名称、回调域名、级别与范围（只做登录的显示「仅登录」）、授权时间。可以修改级别和范围，也可以撤销。撤销后，该应用访问内容立即被拒、refresh token 立即作废，下次使用需要重新授权；只用于登录的 access token 在有效期（最长 1 小时）内仍能读取 userinfo。
   Rejected：显示应用自报的图标——动态注册的应用可以随意填写，插件文档建议不要直接引用。
9. access token 是 JWT，有效期 1 小时；refresh token 有效期 30 天，只发给请求了 `offline_access` 的应用。修改授权的级别或范围后，已签发的 token 立即按新权限判断。撤销后，已签发的 token 立即失效。
   Why：每次请求都按 token 里的用户和应用读取授权记录，没有记录就拒绝。所以 JWT 本身虽然撤不回，权限仍然实时生效。
   签发时间早于当前授权记录的 token 一律拒绝，撤销瞬间签出的 token 不会在重新授权后复活。
10. MCP 接入：
    - 授权服务器的 issuer 是 `<实例地址>/api/auth`，发现端点：
      - `/.well-known/oauth-protected-resource/mcp`
      - `/.well-known/oauth-authorization-server/api/auth`
      - `/api/auth/.well-known/openid-configuration`
    - `/mcp` 没有凭据或凭据无效时返回 401，带 `WWW-Authenticate` 指向资源元数据，scope 为 `content offline_access`。`/mcp` 用插件的 `requireMcpAuth` 校验 OAuth token。
      Why：MCP 客户端按 401 里的 scope 申请授权，不带 `offline_access` 就拿不到 refresh token，每小时要重新授权一次。
    - `/mcp` 和 `/api/v1` 同时接受 token 与 OAuth access token。access token 必须带 `content` scope，且签发对象（resource）是本实例。
    Why：这是 MCP 授权规范要求的发现流程，claude.ai 远程连接器靠它自动完成授权。
11. 授权流程中，未登录的用户先到登录页，三种登录方式都可以用，登录后回到授权页。
12. OAuth 授权使用的签名密钥（用于 id_token 和 JWKS）存在数据库里，由 better-auth 的 jwt 插件管理。
13. 登录态下的接口（`/api/*` 中用会话的部分），写请求的 `Origin` 必须是本站。
    Why：会话 cookie 是 SameSite=Lax，同站的其他子域也会带上；授权确认接口若不校验来源，别的子域可以替主人点「允许」。
14. 敏感操作前重新验证身份（同 MediaWiki 的 reauth）：操作被拒且原因是会话不够新时，弹窗要求验证，通过后自动重试原操作。
    - 账号有 Passkey：只能用 Passkey 验证；没有 Passkey：重新输入密码。
    - 现在需要重新验证的是 better-auth 要求「一天内登录过」的操作：添加 Passkey、解绑 GitHub。
    - 以后的高风险操作（例如删除工作区）由服务端要求会话在几分钟内验证过；账号有 Passkey 时还要求这次验证用的是 Passkey，为此会话要记录登录方式。这部分随第一个高风险操作一起做。
    Why：会话有效期 30 天，敏感操作不能只靠一个可能被借用的登录态；有 Passkey 时密码泄露不应足以完成高风险操作。眼下 Passkey 优先只在前端执行，因为当前的敏感操作本来就允许用密码登录后完成。

## Acceptance
- 登录页可以直接用 Passkey 登录，不用输入邮箱。「账号」页能添加、改名、删除 Passkey。
- 登录超过一天后添加 Passkey：没有 Passkey 时弹出密码验证，有 Passkey 时只弹 Passkey 验证；验证通过后自动继续添加。
- GitHub：
  - 已绑定的 GitHub 账号能登录；
  - 未绑定的 GitHub 账号登录时，提示「网站暂时未开启注册功能」，数据库里没有新增用户；
  - 「账号」页能绑定和解绑 GitHub。
- 在「应用」页新建一个应用后，用标准 OIDC 授权码流程（带 PKCE）走通：授权页只请求 `openid profile email` 时不显示范围选项，拿到的 id_token 能用 JWKS 验证，userinfo 返回本人信息。用这个 access token 调用 `/mcp` 被拒。
- claude.ai 添加远程连接器，地址填 `<实例地址>/mcp`：
  - 自动完成动态注册，跳到本实例的登录页；
  - 在授权页选「指定工作区 + view」后，`list_workspaces` 只列出该工作区，`update_page` 被拒。
- 「已连接的应用」：
  - 把上面的授权改成 `edit` 后，不用重新授权就能 `update_page`；
  - 撤销后，下一次 MCP 调用返回 401。
- 现有 token 调用 MCP、`/api/v1` 和 CMS 接口的行为不变。
